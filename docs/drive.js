const clientId = '80896171214-pkldi8ffd861rrnjclf8dbbfdiafovkt.apps.googleusercontent.com';
const scope = 'https://www.googleapis.com/auth/drive.appdata';
const api = 'https://www.googleapis.com/drive/v3/files';
let token;
let expires;
let sessionFile;

export async function connect() {
  if (!clientId) throw new Error('網站尚待設定 Google OAuth 用戶端 ID。');
  if (!window.google?.accounts?.oauth2) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = resolve;
      script.onerror = () => reject(new Error('無法載入 Google 登入服務。'));
      document.head.append(script);
    });
  }
  const response = await new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope, callback: resolve, error_callback: reject,
    });
    client.requestAccessToken({ prompt: 'select_account' });
  });
  if (!response.access_token || !google.accounts.oauth2.hasGrantedAllScopes(response, scope)) throw new Error('需要授權才能同步案件。');
  token = response.access_token;
  expires = Date.now() + Number(response.expires_in) * 1000;
  sessionFile = undefined;
}

async function request(url, options = {}) {
  if (!token || Date.now() >= expires) throw new Error('請重新連接 Google 帳號。');
  const response = await fetch(url, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token } });
  if (!response.ok) throw new Error('Google 雲端硬碟讀寫失敗（' + response.status + '）。');
  return response.json();
}

export async function latest() {
  const params = new URLSearchParams({ spaces: 'appDataFolder', q: "name = '交通事故案件備份.json' and trashed = false", fields: 'files(id,modifiedTime)', orderBy: 'modifiedTime desc', pageSize: '1' });
  return (await request(api + '?' + params)).files[0];
}

export function read(id) {
  return request(api + '/' + encodeURIComponent(id) + '?alt=media');
}

export async function write(data) {
  const upload = 'https://www.googleapis.com/upload/drive/v3/files';
  if (sessionFile) {
    return request(upload + '/' + encodeURIComponent(sessionFile) + '?uploadType=media&fields=id,modifiedTime', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
  }
  const boundary = 'traffic_' + crypto.randomUUID();
  const metadata = { name: '交通事故案件備份.json', parents: ['appDataFolder'], mimeType: 'application/json' };
  const body = [JSON.stringify(metadata), JSON.stringify(data)].map(part => '--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' + part + '\r\n').join('') + '--' + boundary + '--';
  const created = await request(upload + '?uploadType=multipart&fields=id,modifiedTime', {
    method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body,
  });
  sessionFile = created.id;
  return created;
}
