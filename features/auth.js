export function createAuth({ document, client, pageUrl, defer, onSession }) {
  const message = document.getElementById('auth-message');
  const logout = document.getElementById('logout-button');

  function render(user) {
    document.querySelectorAll('[data-auth-required]').forEach(element => {
      element.hidden = !user;
    });
    document.getElementById('auth-panel').hidden = !!user;
    document.getElementById('account-email').textContent = user?.email || '';
  }

  document.getElementById('auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    const action = event.submitter?.value || 'login';
    const email = document.getElementById('auth-email').value.trim();
    const passwordField = document.getElementById('auth-password');
    const password = passwordField.value;
    const buttons = document.querySelectorAll('#auth-form button');
    buttons.forEach(button => { button.disabled = true; });
    message.textContent = '處理中…';
    try {
      if (!client) throw new Error('Supabase 程式庫未載入，請確認網路後重新整理');
      const result = action === 'signup'
        ? await client.auth.signUp({ email, password, options: { emailRedirectTo: new URL('./', pageUrl).href } })
        : await client.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      passwordField.value = '';
      message.textContent = action === 'signup' && !result.data.session
        ? '註冊請求已送出，請查看驗證信；既有帳號請直接登入。' : '登入成功。';
      if (result.data.session) await onSession(result.data.session);
    } catch (error) {
      message.textContent = '無法完成：' + error.message;
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  });

  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      const { error } = await client.auth.signOut();
      if (error) throw error;
      await onSession(null);
      message.textContent = '已登出。';
    } catch (error) {
      document.getElementById('course-status').textContent =
        '登出失敗：' + error.message + '。請重試。';
    } finally {
      logout.disabled = false;
    }
  });

  function start() {
    if (!client) {
      message.textContent = 'Supabase 程式庫載入失敗。請檢查網路後重新整理。';
      return;
    }
    client.auth.onAuthStateChange((_event, session) => {
      // Schedule database work outside the SDK's Auth callback.
      defer(() => onSession(session).catch(error => {
        message.textContent = '無法完成：' + error.message;
      }));
    });
  }

  return { render, start };
}
