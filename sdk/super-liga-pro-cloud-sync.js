/**
 * Super Liga Pro — adaptador de sincronización central.
 *
 * Usa el estado local existente (localStorage + IndexedDB torneos_pro_media_v49)
 * sin modificar su formato. No contiene claves secretas.
 */
export function createSuperLigaProCloudSync({
  supabaseUrl,
  publishableKey,
  getLicenseCode,
  appKey = "SLP",
  functionName = "app-sync",
  mediaDbName = "torneos_pro_media_v49",
  mediaStoreName = "media",
  onStatus = () => {},
}) {
  const base = String(supabaseUrl || "").replace(/\/+$/, "");
  const key = String(publishableKey || "").trim();
  const app = String(appKey || "").trim().toUpperCase();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(base)) {
    throw new TypeError("La URL de Supabase no es válida.");
  }
  if (!key) throw new TypeError("Falta la clave pública de Supabase.");
  if (!/^[A-Z0-9_-]{2,20}$/.test(app)) throw new TypeError("Código de aplicación no válido.");

  if (!["app-sync", "app-sync-staging"].includes(functionName)) throw new TypeError("Función de sincronización no permitida.");
  const endpoint = base + "/functions/v1/" + functionName;
  let version = null;
  let updatedAt = null;
  let queue = Promise.resolve();
  let dbPromise = null;

  function license() {
    const code = String(typeof getLicenseCode === "function" ? getLicenseCode() : "").trim().toUpperCase();
    if (!new RegExp("^" + app + "-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$").test(code)) {
      throw new Error("No hay una licencia válida guardada para sincronizar.");
    }
    return code;
  }

  async function request(action, extra = {}) {
    let response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: key },
        body: JSON.stringify({ action, app_key: app, code: license(), ...extra }),
      });
    } catch {
      const error = new Error("Sin conexión. Los datos locales se conservaron; intentá sincronizar nuevamente.");
      error.status = 0;
      error.conflict = false;
      throw error;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.error) {
      const error = new Error(result.error || "No se pudo sincronizar.");
      error.status = response.status;
      error.conflict = response.status === 409 || result.conflict === true;
      error.latestVersion = result.latest_version ?? null;
      throw error;
    }
    return result;
  }

  function openMediaDb() {
    if (!("indexedDB" in globalThis)) return Promise.reject(new Error("IndexedDB no está disponible."));
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(mediaDbName);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(mediaStoreName)) {
          db.close();
          reject(new Error("No se encontró el almacenamiento multimedia local existente."));
          return;
        }
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error("No se pudo abrir IndexedDB."));
      req.onblocked = () => reject(new Error("IndexedDB está ocupado por otra pestaña."));
    });
    return dbPromise;
  }

  async function readMedia() {
    const db = await openMediaDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(mediaStoreName, "readonly");
      const store = tx.objectStore(mediaStoreName);
      const keysReq = store.getAllKeys();
      const valuesReq = store.getAll();
      tx.oncomplete = () => resolve(keysReq.result.map((k, i) => ({ key: String(k), value: valuesReq.result[i] })));
      tx.onerror = () => reject(tx.error || new Error("No se pudieron leer las imágenes locales."));
      tx.onabort = () => reject(tx.error || new Error("Lectura multimedia cancelada."));
    });
  }

  async function writeMedia(entries) {
    if (!Array.isArray(entries)) throw new Error("El paquete multimedia remoto no es válido.");
    const db = await openMediaDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(mediaStoreName, "readwrite");
      const store = tx.objectStore(mediaStoreName);
      // La copia remota es un snapshot completo: borrar claves anteriores evita
      // conservar imágenes huérfanas o datos de una copia local distinta.
      store.clear();
      for (const entry of entries) {
        if (!entry || typeof entry.key !== "string" || !entry.key ||
            !/^venue_media_[A-Za-z0-9_-]+$/.test(entry.key) && entry.key !== "app_branding") {
          tx.abort();
          reject(new Error("Se encontró una referencia multimedia remota inválida."));
          return;
        }
        store.put(entry.value, entry.key);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error("No se pudieron restaurar las imágenes."));
      tx.onabort = () => reject(tx.error || new Error("Restauración multimedia cancelada."));
    });
  }

  async function load() {
    onStatus("loading");
    const result = await request("load");
    version = Number.isSafeInteger(result.version) ? result.version : 0;
    updatedAt = result.updated_at || null;
    const data = result.payload && typeof result.payload === "object" && !Array.isArray(result.payload)
      ? result.payload : {};
    const media = Array.isArray(result.media) ? result.media : [];
    onStatus("loaded");
    return { data, media, version, updatedAt, hasRemoteData: version > 0 };
  }

  function save(snapshot, mediaSnapshot) {
    const operation = queue.then(async () => {
      if (version === null) throw new Error("Primero hay que cargar la versión remota y resolver la inicialización.");
      if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        throw new TypeError("El estado local no tiene un formato válido.");
      }
      onStatus("saving");
      const media = Array.isArray(mediaSnapshot) ? mediaSnapshot : await readMedia();
      try {
        const result = await request("save", { payload: snapshot, media, expected_version: version });
        version = Number(result.version);
        updatedAt = result.updated_at || null;
        onStatus("saved");
        return { version, updatedAt };
      } catch (error) {
        onStatus(error.conflict ? "conflict" : "offline");
        throw error;
      }
    });
    queue = operation.catch(() => {});
    return operation;
  }

  async function restore(remote, applySnapshot) {
    if (!remote || !remote.hasRemoteData || typeof applySnapshot !== "function") {
      throw new Error("No hay una copia remota válida para restaurar.");
    }
    onStatus("restoring");
    await writeMedia(remote.media || []);
    await applySnapshot(remote.data);
    version = remote.version;
    updatedAt = remote.updatedAt || null;
    onStatus("restored");
    return { version, updatedAt };
  }

  return Object.freeze({
    load,
    save,
    restore,
    readMediaSnapshot: readMedia,
    getVersion: () => version,
    getUpdatedAt: () => updatedAt,
  });
}
