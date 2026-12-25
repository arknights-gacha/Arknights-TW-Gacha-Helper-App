// 網頁要登入 Google 時（資料上鎖、打開已上鎖的紀錄），由 App 打開瀏覽器分頁（Custom Tab）完成，再把結果交回網頁。
// 在 WebView 裡登入不了：Google 的政策禁止，而且登入視窗會跳到外部瀏覽器，結果回不來。
// 另一半在網站 Arknights-txwy-Gacha-Analyze 的 views/partials/google-login.ejs 和 views/app_login.ejs，要改就一起改。
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

const SITE_ORIGIN = 'https://arknights-txwy-gacha.web.app';
// 只能用 firebaseapp.com：要和 Firebase 的登入中繼頁同網域，web.app 拿不到登入結果
const LOGIN_PAGE = 'https://arknights-txwy-gacha.firebaseapp.com/app-login';
const RETURN_URL = 'gachaapp://google-login';

type Reply = { started: true } | { idToken: string } | { cancelled: true } | { error: string };

// pageUrl 是送出訊息的網頁；inject 在同一個 WebView 裡執行腳本
export async function googleLogin(state: unknown, pageUrl: string, inject: (script: string) => void) {
  // 只替本站登入：WebView 裡也可能開著別的網站
  if (pageUrl !== SITE_ORIGIN && !pageUrl.startsWith(`${SITE_ORIGIN}/`)) return;
  if (typeof state !== 'string' || !/^[0-9a-f]{32}$/.test(state)) return;

  // 登入期間頁面可能換掉了，交出去之前在頁面裡再核對一次網域
  const reply = (r: Reply) =>
    inject(`if (location.origin === '${SITE_ORIGIN}' && window.onAppGoogleLogin) window.onAppGoogleLogin(${JSON.stringify(r)}); true;`);

  reply({ started: true });
  try {
    // createTask: false：分頁疊在 App 上面。切到別的 App 收驗證碼再回來，分頁還在；回到 App 時分頁自動關掉
    const result = await WebBrowser.openAuthSessionAsync(`${LOGIN_PAGE}?state=${state}`, RETURN_URL, { createTask: false });
    if (result.type !== 'success') {
      reply({ cancelled: true });
      return;
    }
    // state 不符：這個結果不是這次登入的（任何網頁都打得開 gachaapp://）
    const { queryParams } = Linking.parse(result.url);
    if (queryParams?.state !== state || typeof queryParams.idToken !== 'string') {
      reply({ error: '登入結果不符，請再試一次。' });
      return;
    }
    reply({ idToken: queryParams.idToken });
  } catch (e) {
    reply({ error: String(e) });
  }
}
