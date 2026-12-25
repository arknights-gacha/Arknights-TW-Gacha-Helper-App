// gachaapp:// 只用來從瀏覽器分頁帶回 Google 登入的結果（lib/google-login.ts 自己會收）。
// 在這裡攔下來，不然 expo-router 會把它當成要切換的畫面，WebView 裡的網頁就不見了
export function redirectSystemPath({ initial }: { path: string; initial: boolean }) {
  return initial ? '/' : '';
}
