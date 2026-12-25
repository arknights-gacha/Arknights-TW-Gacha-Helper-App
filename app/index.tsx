import React, { useRef, useState, useEffect } from 'react';
import { StyleSheet, Alert, BackHandler, View, Text, TouchableOpacity, Linking } from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { checkForUpdate, AvailableUpdate } from '../lib/update-check';
import { googleLogin } from '../lib/google-login';

const INITIAL_URL = 'https://ak.gryphline.com/user/visit';
const ENDPOINT_URL = 'https://arknights-txwy-gacha.web.app/login';
const WEB_URL = 'https://arknights-txwy-gacha.web.app/';

export default function Index() {
  const webviewRef = useRef<any>(null);
  const [hasIntercepted, setHasIntercepted] = useState(false);
  const [currentScreen, setCurrentScreen] = useState('Home'); // 'Home' | 'Capture' | 'Website' | 'Official'
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);

  // 啟動時查一次 GitHub Release，有新版本就在首頁多一個前往下載的按鈕
  useEffect(() => {
    let cancelled = false;
    checkForUpdate().then((u) => {
      if (!cancelled) setUpdate(u);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const backAction = () => {
      // 如果不在起始頁，則回起始頁
      if (currentScreen !== 'Home') {
        setCurrentScreen('Home');
        return true; // 攔截事件，阻止預設行為 (不退出App)
      }
      // 如果在起始頁，則退出
      return false; // 不攔截，讓系統退出App
    };

    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction
    );

    return () => backHandler.remove();
  }, [currentScreen]);

  // 注入官方紀錄頁的腳本。cookie 與 localStorage 會一直留在 WebView 裡，很久沒登入時讀到的是過期的舊值，
  // 所以讀到之後先呼叫後端 getUid 用的同一支官方 API 驗證，有效才送出；失效就清掉官方網域的登入資料並重新載入，
  // 讓官方頁面要求重新登入（等於只對官方網域做「清除應用資料」）。
  // 注意：這段是 template literal，裡面不能出現反引號與 ${，正規表達式的反斜線要寫兩次。
  const injectedJavascript = `
    (function() {
      if (window.__GachaCaptureRunning) return;
      window.__GachaCaptureRunning = true;

      // 同一個分頁裡判定過期的次數（sessionStorage 撐得過 reload）。清過一次、重新登入後還是失效，就不再清，改成回報
      var STALE_KEY = '__gachaCaptureStaleCount';
      var unknownCount = 0;
      // 第一次判定失效時先等 3 秒再驗一次：官方頁面載入後可能正在自己換新權杖，不要太早清掉逼人重新登入
      var staleRechecked = false;

      function post(msg) {
        window.ReactNativeWebView.postMessage(JSON.stringify(msg));
      }

      function readValues() {
        try {
          var cookieMatch = document.cookie.match(/(?:^|;\\s*)ak-user-tw\\s*=\\s*([^;]*)/);
          var cookie = cookieMatch ? cookieMatch[1] : null;
          var roleMeta = window.localStorage.getItem('ONE_ACCOUNT_ROLE_META');
          var token = roleMeta ? JSON.parse(roleMeta).token : null;
          return cookie && token ? { cookie: cookie, token: token } : null;
        } catch (e) {
          return null;
        }
      }

      // 回傳 ok：有效／stale：官方明確說憑證無效／unknown：網路錯誤、5xx、限流等，無法判斷
      function verify(token) {
        return fetch('/user/api/redeem/info', {
          headers: { 'X-Role-Token': token },
          credentials: 'include',
          cache: 'no-store'
        }).then(function(res) {
          return res.json().catch(function() { return null; }).then(function(js) {
            if (res.status === 200 && js && js.code === 0) return { ok: true };
            if (res.status === 401 || res.status === 403 || (res.status === 200 && js && js.code !== 0)) {
              return { stale: true, reason: 'HTTP ' + res.status + ' ' + ((js && (js.reason || js.msg || js.message)) || '') };
            }
            return { unknown: true, reason: 'HTTP ' + res.status };
          });
        }).catch(function(e) {
          return { unknown: true, reason: String(e) };
        });
      }

      // cookie 的 domain 和 path 從 JS 看不到，所以每種可能的組合都試著刪一次。httpOnly 的 cookie 刪不到
      function clearLogin() {
        var names = document.cookie.split(';').map(function(c) { return c.split('=')[0].trim(); }).filter(Boolean);
        var host = location.hostname;
        var domains = ['', '; domain=' + host, '; domain=.' + host.split('.').slice(-2).join('.')];
        var paths = ['/', '/user', location.pathname];
        names.forEach(function(name) {
          domains.forEach(function(d) {
            paths.forEach(function(p) {
              document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=' + p + d;
            });
          });
        });
        try { window.localStorage.clear(); } catch (e) {}
      }

      function tick() {
        var values = readValues();
        if (!values) {
          setTimeout(tick, 1000);
          return;
        }
        verify(values.token).then(function(r) {
          if (r.ok) {
            try { window.sessionStorage.removeItem(STALE_KEY); } catch (e) {}
            post({ type: 'TOKENS_FOUND', cookie: values.cookie, token: values.token });
            return;
          }
          if (r.stale && !staleRechecked) {
            staleRechecked = true;
            setTimeout(tick, 3000);
            return;
          }
          if (r.stale) {
            var count = 1;
            try {
              count = Number(window.sessionStorage.getItem(STALE_KEY) || 0) + 1;
              window.sessionStorage.setItem(STALE_KEY, String(count));
            } catch (e) {}
            if (count >= 2) {
              post({ type: 'TOKEN_CHECK_FAILED', reason: r.reason });
              return;
            }
            post({ type: 'TOKENS_STALE' });
            clearLogin();
            location.reload();
            return;
          }
          unknownCount += 1;
          if (unknownCount >= 3) {
            post({ type: 'TOKEN_CHECK_FAILED', reason: r.reason });
            return;
          }
          setTimeout(tick, 3000);
        });
      }

      tick();
    })();
    true;
  `;

  const onMessage = (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'GOOGLE_LOGIN') {
        googleLogin(data.state, event.nativeEvent.url, (script) => webviewRef.current?.injectJavaScript(script));
        return;
      }
      if (currentScreen !== 'Capture') return;

      if (data.type === 'TOKENS_STALE') {
        Alert.alert('登入狀態已過期', '已清除舊的登入資料，請在官方頁面重新登入。');
        return;
      }
      if (data.type === 'TOKEN_CHECK_FAILED') {
        Alert.alert('無法確認登入狀態', `官方回應：${data.reason}\n請稍後再試；如果一直失敗，再清除應用資料。`);
        setCurrentScreen('Home');
        return;
      }
      if (data.type === 'TOKENS_FOUND' && !hasIntercepted) {
        console.log('Got tokens');
        setHasIntercepted(true);
        Alert.alert('攔截成功', '已取得 Token 與 Cookie！即將導向分析頁面...');

        const postScript = `
          var form = document.createElement("form");
          form.method = "POST";
          form.action = "${ENDPOINT_URL}";
          
          var cookieField = document.createElement("input");
          cookieField.type = "hidden";
          cookieField.name = "cookie";
          cookieField.value = "${data.cookie}";
          form.appendChild(cookieField);

          var tokenField = document.createElement("input");
          tokenField.type = "hidden";
          tokenField.name = "token";
          tokenField.value = "${data.token}";
          form.appendChild(tokenField);

          var methodField = document.createElement("input");
          methodField.type = "hidden";
          methodField.name = "method";
          methodField.value = "cookie";
          form.appendChild(methodField);

          document.body.appendChild(form);
          form.submit();
        `;
        webviewRef.current.injectJavaScript(postScript);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const renderHome = () => {
    return (
      <View style={styles.homeContainer}>
        <View style={styles.titleWrapper}>
          <Text style={styles.titleText}>明日方舟繁中服尋訪紀錄分析</Text>
        </View>

        <View style={styles.buttonContainer}>
          {update && (
            <TouchableOpacity
              style={styles.updateButton}
              onPress={() => Linking.openURL(update.url)}
            >
              <Text style={styles.updateButtonText}>有新版本 v{update.version}，前往下載</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => {
              setHasIntercepted(false);
              setCurrentScreen('Capture');
            }}
          >
            <Text style={styles.primaryButtonText}>開始抓取紀錄</Text>
          </TouchableOpacity>

          <TouchableOpacity 
            style={styles.secondaryButton}
            onPress={() => setCurrentScreen('Website')}
          >
            <Text style={styles.secondaryButtonText}>前往分析網站</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => setCurrentScreen('Official')}
          >
            <Text style={styles.secondaryButtonText}>前往官方網站</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {currentScreen === 'Home' && renderHome()}

      {currentScreen === 'Capture' && (
        <WebView 
          ref={webviewRef}
          source={{ uri: INITIAL_URL }} 
          style={styles.webview}
          injectedJavaScript={injectedJavascript}
          onMessage={onMessage}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
        />
      )}

      {currentScreen === 'Website' && (
        <WebView
          ref={webviewRef}
          source={{ uri: WEB_URL }}
          style={styles.webview}
          onMessage={onMessage}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
        />
      )}

      {/* 和抓取同一頁，但不注入腳本、不送到分析網站。要換帳號的人在這裡用官方的「退出登入」 */}
      {currentScreen === 'Official' && (
        <WebView
          source={{ uri: INITIAL_URL }}
          style={styles.webview}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  homeContainer: {
    flex: 1,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 25,
  },
  titleWrapper: {
    marginVertical: 45,
    paddingVertical: 35,
    paddingHorizontal: 20,
    width: '100%',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 6,
    // 試圖還原 HgfD8Q 的科技感框線感
    borderTopColor: '#1bd1fe',
    borderBottomColor: '#1bd1fe',
    backgroundColor: 'rgba(10, 10, 10, 0.6)',
  },
  titleText: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '500',
    textAlign: 'center',
    letterSpacing: 1.5,
  },
  buttonContainer: {
    width: '100%',
    maxWidth: 320,
    gap: 20,
  },
  primaryButton: {
    backgroundColor: '#1bd1fe',
    paddingVertical: 16,
    borderRadius: 6,
    alignItems: 'center',
    shadowColor: '#1bd1fe',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 3,
  },
  primaryButtonText: {
    color: '#000000',
    fontSize: 18,
    fontWeight: 'bold',
    letterSpacing: 1,
  },
  secondaryButton: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: '#1bd1fe',
    paddingVertical: 16,
    borderRadius: 6,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: '#1bd1fe',
    fontSize: 18,
    fontWeight: 'bold',
    letterSpacing: 1,
  },
  updateButton: {
    backgroundColor: 'rgba(255, 204, 51, 0.12)',
    borderWidth: 1.5,
    borderColor: '#ffcc33',
    paddingVertical: 12,
    borderRadius: 6,
    alignItems: 'center',
  },
  updateButtonText: {
    color: '#ffcc33',
    fontSize: 16,
    fontWeight: 'bold',
    letterSpacing: 1,
  },
  webview: {
    flex: 1,
    backgroundColor: '#000000',
  },
});
