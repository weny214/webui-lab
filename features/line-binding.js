const challengeId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function createLineBinding({ document, client, location, confirm }) {
  const get = name => document.getElementById('line-binding-' + name);
  const candidate = new URL(location.href).searchParams.get('line_link');
  const challenge = challengeId.test(candidate) ? candidate : null;
  let owner;
  let version = 0;
  let linked = false;
  let busy = false;

  function render() {
    get('start').hidden = !owner || !challenge || linked;
    get('unlink').hidden = !owner || !linked;
    get('refresh').disabled = !owner || busy;
    get('start').disabled = get('unlink').disabled = busy;
    get('state').textContent = linked ? 'LINE 已綁定。' :
      '尚未綁定 LINE。請在 LINE 官方帳號的私聊傳送「綁定」，再開啟收到的連結。';
  }

  async function run(operation) {
    if (!owner || busy) return;
    const current = version;
    const active = () => current === version;
    busy = true;
    render();
    get('status').textContent = '';
    try {
      await operation(active);
    } catch {
      if (active()) get('status').textContent = 'LINE 綁定操作失敗，請重試。';
    } finally {
      if (active()) {
        busy = false;
        render();
      }
    }
  }

  function refresh() {
    return run(async active => {
      const { data, error } = await client.rpc('studyhub_line_status');
      if (error) throw error;
      if (active()) linked = data === true;
    });
  }

  get('refresh').addEventListener('click', refresh);
  get('unlink').addEventListener('click', () => {
    if (!linked || busy || !confirm('確定解除 LINE 帳號綁定？')) return;
    return run(async active => {
      const { error } = await client.rpc('studyhub_line_unlink');
      if (error) throw error;
      if (active()) linked = false;
    });
  });
  get('start').addEventListener('click', () => {
    if (!challenge || linked) return;
    return run(async active => {
      const { data, error } = await client.rpc('studyhub_line_start', { p_challenge: challenge });
      if (error) throw error;
      if (!active()) return;
      if (!data?.token || !data?.nonce) {
        get('status').textContent = '連結已失效或已綁定。請重新讀取狀態，或回 LINE 傳送「綁定」。';
        return;
      }
      const url = new URL('https://access.line.me/dialog/bot/accountLink');
      url.search = new URLSearchParams({ linkToken: data.token, nonce: data.nonce }).toString();
      location.assign(url.href);
    });
  });

  return {
    setUser(id) {
      version++;
      owner = id;
      linked = busy = false;
      get('status').textContent = '';
      render();
      return refresh();
    }
  };
}
