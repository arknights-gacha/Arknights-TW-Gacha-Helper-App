// 啟動時檢查 GitHub Release 有沒有比自己新的版本。
// App 是從 GitHub Release 下載 APK 安裝的，沒有商店幫忙通知更新，不檢查的話使用者會一直停在舊版。
// 自己的版本讀打包時的 app.json。android-release workflow 會擋下 tag 和 app.json 版本不一致的發版，
// 否則 App 會永遠以為有新版本。
import appJson from '../app.json';

const LATEST_RELEASE_API = 'https://api.github.com/repos/arknights-gacha/Arknights-TW-Gacha-Helper-App/releases/latest';

export const APP_VERSION: string = appJson.expo.version;

export type AvailableUpdate = { version: string; url: string };

// 'v1.0.3' 或 '1.0.3' → [1, 0, 3]；格式不對回傳 null
function parseVersion(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? m.slice(1).map(Number) : null;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// 沒網路、查不到、被 GitHub 限流（每個 IP 每小時 60 次）都回傳 null，不打擾使用者。
// 這支 API 只回傳正式版，草稿和預覽版不會被當成新版本。
export async function checkForUpdate(current: string = APP_VERSION): Promise<AvailableUpdate | null> {
  try {
    const res = await fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return null;
    const release = await res.json();
    const tag = typeof release.tag_name === 'string' ? release.tag_name : '';
    const url = typeof release.html_url === 'string' ? release.html_url : '';
    if (!url.startsWith('https://github.com/') || !isNewerVersion(tag, current)) return null;
    return { version: tag.replace(/^v/, ''), url };
  } catch {
    return null;
  }
}
