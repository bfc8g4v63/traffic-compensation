export const MAX_FILE = 15 * 1024 * 1024;
const fileType = /\.(pdf|docx?|xlsx?|txt|csv|jpe?g|png|webp|gif|hei[cf])$/i;
export const canPreview = (name) => /\.(jpe?g|png|webp|gif)$/i.test(name);
export const allowedFile = (name, size) => typeof name === 'string' && name.length <= 255 &&
  fileType.test(name) && Number.isFinite(size) && size > 0 && size <= MAX_FILE;

let database;
function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('traffic-claim-attachments', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('attachments', { keyPath: 'id' }).createIndex('caseId', 'caseId');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('附件儲存空間暫時無法開啟。'));
    }).catch((error) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

export async function listFiles(caseId) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const store = db.transaction('attachments').objectStore('attachments');
    const request = caseId ? store.index('caseId').getAll(caseId) : store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function writeFiles(write) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('attachments', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('附件無法儲存。'));
    try {
      write(tx.objectStore('attachments'));
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export const saveFiles = (files) => writeFiles((store) => files.forEach((file) => store.add(file)));
export const removeFiles = (ids) => writeFiles((store) => ids.forEach((id) => store.delete(id)));

export function packFile({ caseId, name, blob }) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ caseId, name, content: reader.result.split(',')[1] });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function restoreFiles(files, caseIds) {
  if (!Array.isArray(files)) throw new Error('備份附件格式無效。');
  return files.map(({ caseId, name, content }) => {
    if (!caseIds.has(caseId) || typeof content !== 'string' || content.length > Math.ceil(MAX_FILE / 3) * 4) {
      throw new Error('備份內有無效的附件。');
    }
    const bytes = Uint8Array.from(atob(content), (value) => value.charCodeAt(0));
    if (!allowedFile(name, bytes.length)) throw new Error('備份內有不支援的附件。');
    return { id: crypto.randomUUID(), caseId, name, blob: new Blob([bytes]) };
  });
}
