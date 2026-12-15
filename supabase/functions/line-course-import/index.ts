import { createWebhook } from './protocol.mjs';

function required(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error('Missing environment variable: ' + name);
  return value;
}

const secret = required('LINE_CHANNEL_SECRET');
const accessToken = required('LINE_CHANNEL_ACCESS_TOKEN');
const webUrl = required('STUDYHUB_WEB_URL');
const supabase = required('SUPABASE_URL');
const serviceKey = required('SUPABASE_SERVICE_ROLE_KEY');

Deno.serve(createWebhook({
  secret, webUrl,
  async db(name: string, values: object) {
    const response = await fetch(supabase + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(values)
    });
    if (!response.ok) throw new Error('Database request failed');
    return response.json();
  },
  async line(path: string, values?: object) {
    const response = await fetch('https://api.line.me/v2/bot/' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: values && JSON.stringify(values)
    });
    if (!response.ok) throw new Error('LINE request failed');
    return path.endsWith('/linkToken') ? response.json() : null;
  }
}));
