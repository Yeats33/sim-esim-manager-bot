export default {
  async fetch(request, env, ctx) {
    try {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith(`/webhook/${env.TELEGRAM_TOKEN}`)) {
        const update = await request.json();
        return await handleTelegramUpdate(update, env);
      }
      if (pathname.startsWith('/cron/apply_fees')) {
        await applyMonthlyFees(env);
        return new Response('Fees applied', { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    } catch (err) {
      return new Response('Error', { status: 500 });
    }
  },
  async scheduled(event, env, ctx) {
    await applyMonthlyFees(env);
  }
};

const LANGS = {
  en: {
    welcome: 'Welcome! Use /add to add SIM, /list to list all your SIMs.',
    trialExpired: 'Trial expired. Please activate with /activate <code>.',
    activated: 'Your account has been activated.'
  },
  zh: {
    welcome: '欢迎！使用 /add 添加 SIM，/list 列出所有 SIM。',
    trialExpired: '试用期已到期。请输入授权码 /activate <code>。',
    activated: '您的授权已激活。'
  }
};

function t(lang, key) {
  return (LANGS[lang] && LANGS[lang][key]) || LANGS.en[key] || key;
}

async function handleTelegramUpdate(update, env) {
  const message = update.message || update.edited_message;
  if (!message || !message.text) {
    return new Response('OK');
  }
  const userId = String(message.from.id);
  const lang = message.from.language_code || 'en';
  const text = message.text.trim();
  try {
    await ensureUserAuth(env, userId, lang);
  } catch (err) {
    // trial expired
    await sendMessage(env, message.chat.id, t(lang, 'trialExpired'));
    return new Response('OK');
  }
  if (text.startsWith('/start')) {
    await sendMessage(env, message.chat.id, t(lang, 'welcome'));
  } else if (text.startsWith('/activate')) {
    const parts = text.split(' ');
    if (parts.length >= 2) {
      const code = parts[1].trim();
      await activateLicense(env, userId, code, lang, message.chat.id);
    }
  }
  // TODO: handle other commands: /add, /list, /view, etc.
  return new Response('OK');
}

async function ensureUserAuth(env, userId) {
  const recordJson = await env.AUTH_KV.get(`auth:${userId}`);
  if (!recordJson) {
    const now = Date.now();
    const expiry = now + 14 * 24 * 3600 * 1000;
    await env.AUTH_KV.put(`auth:${userId}`, JSON.stringify({ plan: 'trial', start: now, expiry }));
    return;
  }
  const record = JSON.parse(recordJson);
  if (record.expiry && Date.now() > record.expiry) {
    throw new Error('expired');
  }
}

async function activateLicense(env, userId, code, lang, chatId) {
  const secret = env.SECRET;
  const queryRes = await fetch(`https://open.idatariver.com/mapi/license/query?code=${encodeURIComponent(code)}`, {
    headers: { Authorization: `Bearer ${secret}` }
  });
  if (!queryRes.ok) {
    await sendMessage(env, chatId, 'Invalid license code.');
    return;
  }
  const queryData = await queryRes.json();
  // call activate endpoint
  const actRes = await fetch('https://open.idatariver.com/mapi/license/activate', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ code })
  });
  if (!actRes.ok) {
    await sendMessage(env, chatId, 'Failed to activate license.');
    return;
  }
  const actData = await actRes.json();
  const now = Date.now();
  const expiry = actData.expiry ? new Date(actData.expiry).getTime() : null;
  await env.AUTH_KV.put(`auth:${userId}`, JSON.stringify({ plan: actData.type || 'paid', start: now, expiry, code }));
  await sendMessage(env, chatId, t(lang, 'activated'));
}

async function sendMessage(env, chatId, text) {
  const url = `https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`;
  await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text })
  });
}

async function applyMonthlyFees(env) {
  // Placeholder: iterate all SIM records and deduct monthly fees from balance
  // You can use env.SIMS_KV.list() with a prefix to fetch all SIM entries.
}
