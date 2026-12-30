import fs from 'node:fs';
import vm from 'node:vm';

const loader = fs.readFileSync('index.html', 'utf8');
const source = fs.readFileSync('Torneos_Pro_V110.html');
const match = loader.match(/<script>([\\s\\S]*?)<\\/script>/i);
if (!match) throw new Error('No se encontró el script cargador en index.html');

let rendered = '';
let finish, timeout;
const done = new Promise((resolve, reject) => {
  finish = resolve;
  timeout = setTimeout(() => reject(new Error('El armado de la aplicación superó el tiempo permitido.')), 15000);
});
const loadNode = { textContent: '', after() {} };
const documentMock = {
  getElementById(id) { return id === 'load' ? loadNode : null; },
  open() {},
  write(value) { rendered = String(value); },
  close() { finish(); }
};
const fetchMock = async () => new Response(source, {
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8' }
});

const context = {
  document: documentMock,
  fetch: fetchMock,
  AbortController,
  TextDecoder,
  Uint8Array,
  setTimeout,
  clearTimeout,
  console,
  location: { reload() {} }
};
vm.runInNewContext(match[1], context, { timeout: 15000 });
await done;
clearTimeout(timeout);

if (rendered.length < 5000000) throw new Error('El HTML final quedó incompleto: ' + rendered.length + ' caracteres.');
if (!rendered.includes("TP_LICENSE_ENDPOINT='https://qjyczsqnyjesytqhhhwv.supabase.co/functions/v1/license-validate'")) throw new Error('Falta la integración de activación.');
if (!rendered.includes("functionName:'app-sync-staging'")) throw new Error('La sincronización no apunta al entorno staging.');
if (!rendered.includes('bootTorneosProV109')) throw new Error('No se encontró el arranque original de V110.');

fs.writeFileSync('index.html', rendered, 'utf8');
console.log('Aplicación lista: index.html generado (' + Buffer.byteLength(rendered, 'utf8') + ' bytes).');
