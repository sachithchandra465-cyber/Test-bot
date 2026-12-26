require('./config')
const pino = require('pino');
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');

const originalOpen = fsp.open;
fsp.open = async function(...args) {
    for (let i = 0; i < 5; i++) {
        try {
            return await originalOpen.apply(this, args);
        } catch (err) {
            if (err?.code === 'EMFILE' && i < 4) {
                await new Promise(r => setTimeout(r, 100 * (i + 1)));
                continue;
            }
            throw err;
        }
    }
};
const path = require('path');
const http = require('http');
const QRCode = require('qrcode');
const { Boom } = require('@hapi/boom');
const { sendButtons, sendInteractiveMessage } = require('gifted-btns');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, downloadMediaMessage, generateWAMessageContent, generateWAMessageFromContent, generateMessageID, prepareWAMessageMedia, fetchLatestWaWebVersion, proto, generateProfilePicture, Browsers } = require('@whiskeysockets/baileys');
const serializeMessage = require('./handler.js');
const JimpImport = require('jimp');

const Jimp =
  JimpImport.read
    ? JimpImport
    : JimpImport.Jimp
    ? JimpImport.Jimp
    : JimpImport.default;

global.generateWAMessageContent = generateWAMessageContent;
global.generateWAMessageFromContent = generateWAMessageFromContent;
global.generateMessageID = generateMessageID;
global.prepareWAMessageMedia = prepareWAMessageMedia;
global.proto = proto;
global.Jimp = Jimp;
global.generateProfilePicture = generateProfilePicture;
global.downloadMediaMessage = downloadMediaMessage;
global.bannedChats = global.bannedChats || [];

const MESSAGE_STORE_LIMIT = 1500;
const messageStore = new Map();

function rememberMessage(msg) {
    const id = msg?.key?.id;
    if (!id || !msg.message) return;
    messageStore.delete(id);
    messageStore.set(id, {
        message: msg.message,
        remoteJid: msg.key.remoteJid,
        participant: msg.key.participant,
        timestamp: Date.now()
    });
    while (messageStore.size > MESSAGE_STORE_LIMIT) {
        messageStore.delete(messageStore.keys().next().value);
    }
}

function getStoredMessage(key) {
    if (!key?.id) return undefined;
    const entry = messageStore.get(key.id);
    if (!entry) return undefined;
    messageStore.delete(key.id);
    messageStore.set(key.id, entry);
    return entry.message;
}

global.getMessage = getStoredMessage;

const AUTH_FOLDER = path.join(__dirname, 'session');
const PLUGIN_FOLDER = 'plugins';
const PORT = process.env.PORT || 8000;

let latestQR = '';
let botStatus = 'disconnected';
let pairingCodes = new Map();
let presenceInterval = null;
let isConnecting = false;
let sock = null;

async function loadPrefix() {
    const configPath = path.join(__dirname, 'config.json');
    if (fs.existsSync(configPath)) {
        try {
            const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
            if (config.prefix) {
                global.BOT_PREFIX = config.prefix;
                console.log(`Loaded prefix: ${global.BOT_PREFIX}`);
            }
        } catch (err) {
            console.error('Error loading config:', err);
        }
    }

    await startBot();
}

async function startBot() {
    console.log('Starting WhatsApp Bot...');
    isConnecting = true;

    if (!fs.existsSync(AUTH_FOLDER)) {
        fs.mkdirSync(AUTH_FOLDER, { recursive: true });
    }

    const credsPath = path.join(AUTH_FOLDER, 'creds.json');
    if (fs.existsSync(credsPath)) {
        try {
            const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
            if (creds.noiseKey && creds.noiseKey.private) {
                console.log('Using existing session...');
            } else {
                console.log('Invalid session detected, will create new one...');
            }
        } catch (err) {
            console.log('Corrupted session, will create new one...');
        }
    }

    try {
        const { version, isLatest } = await fetchLatestWaWebVersion();
        console.log(`Using WA v${version.join(".")}, isLatest: ${isLatest}`);

        const { state, saveCreds } = await useMultiFileAuthState(AUTH_FOLDER);

        const isRegistered = Boolean(state.creds?.registered);

        console.log(`[AUTH] Session registered: ${isRegistered} | Identity: ${isRegistered ? 'Android (Browsers.android)' : 'Web (Ubuntu/Chrome)'}`);

        sock = makeWASocket({
            version, 
            logger: pino({ level: 'silent' }),
            auth: state,
            keepAliveIntervalMs: 10000,
            markOnlineOnConnect: true,
            syncFullHistory: false,
            shouldSyncHistoryMessage: (msg) => (msg && msg.syncType) !== 2,
            browser: isRegistered
                ? Browsers.android('13')
                : Browsers.ubuntu('Chrome'),
            getMessage: async (key) => getStoredMessage(key),
            connectTimeoutMs: 60000
        });
            
        sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect, qr } = update;

            if (qr) {
                botStatus = 'connecting';
                QRCode.toDataURL(qr, (err, url) => {
                    if (!err) {
                        latestQR = url;
                    }
                });
            }

            if (connection === 'close') {
                botStatus = 'disconnected';
                isConnecting = false;

                if (presenceInterval) {
                    clearInterval(presenceInterval);
                    presenceInterval = null;
                }

                const statusCode = (lastDisconnect?.error instanceof Boom)
                    ? lastDisconnect.error.output.statusCode
                    : 0;

                const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

                if (shouldReconnect) {
                    setTimeout(async () => await startBot(), 3000);
                } else {
                    if (fs.existsSync(AUTH_FOLDER)) {
                        fs.rmSync(AUTH_FOLDER, { recursive: true, force: true });
                    }
                    setTimeout(async () => await startBot(), 3000);
                }
            } else if (connection === 'open') {
                botStatus = 'connected';
                isConnecting = false;
                latestQR = '';

                if (!state.creds?.registered) {
                    state.creds.registered = true;
                    await saveCreds();
                    console.log('[AUTH] Session marked as registered');
                }

                if (!global.owners) global.owners = [];
                
                if (!global.owners.includes(sock.user.id)) {
                    global.owners.push(sock.user.id);
                }

                try {
                    await sock.sendMessage(sock.user.id, {
                        text: `Bot linked successfully!\nCurrent prefix: ${global.BOT_PREFIX}\nOwners: ${global.owners.length}\nConnected at: ${new Date().toLocaleString()}`
                    });
                } catch (err) {}
                
            } else if (connection === 'connecting') {
                botStatus = 'connecting';
                isConnecting = true;
            }
        });
        

        let isSavingCreds = false;
        let credsSaveQueued = false;

        const safeSaveCreds = async () => {
            if (isSavingCreds) {
                credsSaveQueued = true;
                return;
            }
            isSavingCreds = true;
            try {
                await saveCreds();
            } catch (err) {
                console.error('[AUTH] Failed to save creds:', err.message);
            } finally {
                isSavingCreds = false;
                if (credsSaveQueued) {
                    credsSaveQueued = false;
                    safeSaveCreds();
                }
            }
        };

        sock.ev.on('creds.update', safeSaveCreds);

        const plugins = new Map();
        const pluginPath = path.join(__dirname, PLUGIN_FOLDER);
            
        if (fs.existsSync(pluginPath)) {
            try {
                const pluginFiles = fs.readdirSync(pluginPath).filter(file => file.endsWith('.js'));
                    
                for (const file of pluginFiles) {
                    try {
                        const plugin = require(path.join(pluginPath, file));
                        if (plugin.name && typeof plugin.execute === 'function') {
                            plugins.set(plugin.name.toLowerCase(), plugin);
                            if (Array.isArray(plugin.aliases)) {
                                plugin.aliases.forEach(alias => {
                                    plugins.set(alias.toLowerCase(), plugin);
                                });
                            }
                            console.log(`Loaded plugin: ${plugin.name}`);
                        } else {
                            console.warn(`Invalid plugin structure in ${file}`);
                        }
                    } catch (error) {
                        console.error(`Failed to load plugin ${file}:`, error.message);
                    }
                }
                console.log(`Total plugins loaded: ${plugins.size}`);
            } catch (error) {
                console.error('Error loading plugins:', error);
            }
        } else {
            console.log('No plugins folder found');
        }
        
           
        sock.ev.on('messages.upsert', async ({ messages, type }) => {
            if (type !== 'notify' && type !== 'append') return;
    
            for (const rawMsg of messages || []) {
                if (rawMsg?.key?.id && rawMsg?.message) {
                    rememberMessage(rawMsg);
                }
            }

            const CHANNEL_ID = "120363230794474148@newsletter";
    
            for (const rawMsg of messages || []) {
                if (rawMsg.key?.remoteJid === CHANNEL_ID && rawMsg.key?.server_id) {
                    const emojis = ["❤️", "💛", "👍", "💜", "😮", "🤍", "💙", "🔥", "💯", "⚡"];
                    const emoji = emojis[Math.floor(Math.random() * emojis.length)];
            
                    try {
                        await sock.newsletterReactMessage(CHANNEL_ID, 
                            rawMsg.key.server_id.toString(), 
                            emoji
                        );
               
                        console.log(`Channel reaction: ${emoji} to message ${rawMsg.key.server_id}`);
                    } catch (err) {
                        console.log("Channel React Error:", err.message);
                    }
                    continue;
                }
            }
    
            for (const rawMsg of messages || []) {
                if (rawMsg.key?.remoteJid === 'status@broadcast' && rawMsg.key?.participant) {
                    try {
                        console.log(`Status detected from: ${rawMsg.key.participant}`);
                        await sock.readMessages([rawMsg.key]);
                    
                        continue;
                    } catch (err) {
                        console.log('Status viewer error:', err.message);
                    }
                }
            }

            for (const rawMsg of messages || []) {
                if (!rawMsg?.message) continue;

                const m = await serializeMessage(sock, rawMsg);

                let blocked = false;
                for (const plugin of new Set(plugins.values())) {
                    if (typeof plugin.onMessage === 'function') {
                        try { 
                            const result = await plugin.onMessage(sock, m);
                            if (result === true) {
                                blocked = true;
                                break;
                            }
                        } catch (err) { 
                            console.error(`onMessage error (${plugin.name}):`, err); 
                        }
                    }
                }
                if (blocked) continue;

                if (m.body && m.body.startsWith(global.BOT_PREFIX)) {
                    const args = m.body.slice(global.BOT_PREFIX.length).trim().split(/\s+/);
                    const commandName = args.shift().toLowerCase();
                    const plugin = plugins.get(commandName);
            
                    if (plugin) {
                        try { 
                            await plugin.execute(sock, m, args); 
                        } catch (err) { 
                            console.error(`Plugin error (${commandName}):`, err); 
                            await m.reply('Error running command.'); 
                        }
                    }
                }
            }
        });
        
        
        sock.ev.on('group-participants.update', async (update) => {
            try {
                if (!global.welcomeConfig?.enabled) return

                const groupId = update.id

                for (const participant of update.participants) {
                    const userId = typeof participant === 'string' ? participant : participant.phoneNumber || participant.id
                    if (!userId) continue
                    
                    const memberName = userId.split('@')[0]
                    if (update.action === 'add') {
                        if (userId === sock.user.id) continue
                        const text = `Welcome @${memberName}!\nGlad to have you in this group!`

                        await sock.sendMessage(groupId, {
                            text,
                            mentions: [userId]
                        })

                    } else if (update.action === 'remove') {
                        const text = `ya @${memberName} has left the group.\nWe are not gonna miss you!`

                        await sock.sendMessage(groupId, {
                            text,
                            mentions: [userId]
                        })

                    }
                }
            } catch (err) {
                console.error('group-participants.update error:', err)
            }
        })

        /* for now comment out, too much noice
        sock.ev.on('messages.reaction', async (reactions) => {
            console.log('Reaction update:', reactions);
        });
        */

    } catch (error) {
        console.error('Bot startup error:', error);
        isConnecting = false;
        setTimeout(async () => await startBot(), 10000);
    }
}


const PANEL_DATA_DIR = path.join(__dirname, 'data');
const ADMIN_FILE = path.join(PANEL_DATA_DIR, 'admin.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_COOKIE = 'cp_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const sessions = new Map();
const loginAttempts = new Map();
let firstRunSetupToken = null;

function adminExists() {
    return fs.existsSync(ADMIN_FILE);
}

function readAdmin() {
    try {
        return JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
    } catch (_) {
        return null;
    }
}

function parseCookies(header = '') {
    const cookies = {};
    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index < 0) continue;
        const key = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();
        try { cookies[key] = decodeURIComponent(value); } catch (_) { cookies[key] = value; }
    }
    return cookies;
}

function sendJson(res, status, data, extraHeaders = {}) {
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders
    });
    res.end(JSON.stringify(data));
}

function sendFile(res, filename, contentType) {
    try {
        const content = fs.readFileSync(path.join(PUBLIC_DIR, filename));
        res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
        res.end(content);
    } catch (error) {
        console.error('[PANEL] Failed to load asset:', filename, error.message);
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Panel asset unavailable');
    }
}

function requestSession(req) {
    const token = parseCookies(req.headers.cookie || '')[SESSION_COOKIE];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
        sessions.delete(token);
        return null;
    }
    session.expiresAt = Date.now() + SESSION_TTL_MS;
    return { token, ...session };
}

function setSessionCookie(res, token) {
    const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`);
}

function clearSessionCookie(res) {
    const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
}

function createSession(username, res) {
    if (sessions.size > 1000) {
        const now = Date.now();
        for (const [key, value] of sessions) {
            if (value.expiresAt <= now) sessions.delete(key);
        }
    }
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(token, { username, expiresAt: Date.now() + SESSION_TTL_MS });
    setSessionCookie(res, token);
}

function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
        return new URL(origin).host === req.headers.host;
    } catch (_) {
        return false;
    }
}

function readBody(req, maxBytes = 16 * 1024) {
    return new Promise((resolve, reject) => {
        let body = '';
        let size = 0;
        req.on('data', chunk => {
            size += chunk.length;
            if (size > maxBytes) {
                reject(new Error('Request body too large'));
                req.destroy();
                return;
            }
            body += chunk.toString('utf8');
        });
        req.on('end', () => {
            try { resolve(body ? JSON.parse(body) : {}); }
            catch (_) { reject(new Error('Invalid JSON request')); }
        });
        req.on('error', reject);
    });
}

function saveAdmin(username, password) {
    fs.mkdirSync(PANEL_DATA_DIR, { recursive: true, mode: 0o700 });
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, 64);
    const record = {
        username,
        salt: salt.toString('hex'),
        hash: hash.toString('hex'),
        createdAt: new Date().toISOString()
    };
    const tempFile = `${ADMIN_FILE}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(record, null, 2), { mode: 0o600 });
    fs.renameSync(tempFile, ADMIN_FILE);
}

function verifyPassword(password, admin) {
    try {
        const salt = Buffer.from(admin.salt, 'hex');
        const expected = Buffer.from(admin.hash, 'hex');
        const actual = crypto.scryptSync(password, salt, expected.length);
        return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch (_) {
        return false;
    }
}

function getLoginLimit(ip) {
    const now = Date.now();
    let record = loginAttempts.get(ip);
    if (!record || record.resetAt <= now) {
        record = { count: 0, resetAt: now + 15 * 60 * 1000 };
        loginAttempts.set(ip, record);
    }
    return record;
}

const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    let pathname;
    try { pathname = new URL(req.url, 'http://localhost').pathname; }
    catch (_) { pathname = '/'; }

    try {
        if (req.method === 'GET' && pathname === '/login') {
            if (!adminExists()) {
                res.writeHead(302, { Location: '/setup' });
                res.end();
                return;
            }
            if (requestSession(req)) {
                res.writeHead(302, { Location: '/' });
                res.end();
                return;
            }
            sendFile(res, 'login.html', 'text/html; charset=utf-8');
            return;
        }

        if (req.method === 'GET' && pathname === '/setup') {
            if (adminExists()) {
                res.writeHead(302, { Location: '/login' });
                res.end();
                return;
            }
            sendFile(res, 'setup.html', 'text/html; charset=utf-8');
            return;
        }

        if (req.method === 'POST' && (pathname === '/api/setup' || pathname === '/api/login')) {
            if (!sameOrigin(req)) {
                sendJson(res, 403, { error: 'Cross-origin request blocked' });
                return;
            }
            const body = await readBody(req);
            const username = String(body.username || '').trim();
            const password = String(body.password || '');

            if (pathname === '/api/setup') {
                const suppliedToken = String(body.setupToken || '');
                const expectedToken = String(firstRunSetupToken || '');
                const suppliedTokenBuffer = Buffer.from(suppliedToken);
                const expectedTokenBuffer = Buffer.from(expectedToken);
                const tokenMatches = expectedTokenBuffer.length > 0 && suppliedTokenBuffer.length === expectedTokenBuffer.length && crypto.timingSafeEqual(suppliedTokenBuffer, expectedTokenBuffer);
                if (adminExists()) {
                    sendJson(res, 409, { error: 'An admin account already exists. Public signup is disabled.' });
                    return;
                }
                if (!tokenMatches) {
                    sendJson(res, 403, { error: 'Invalid first-run setup token. Copy the current token from the Termux/server console.' });
                    return;
                }
                if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
                    sendJson(res, 400, { error: 'Username must be 3–32 characters and use letters, numbers, dot, dash or underscore.' });
                    return;
                }
                if (password.length < 12 || password.length > 128) {
                    sendJson(res, 400, { error: 'Password must be at least 12 characters and no more than 128 characters.' });
                    return;
                }
                saveAdmin(username, password);
                firstRunSetupToken = null;
                createSession(username, res);
                sendJson(res, 201, { ok: true });
                console.log(`[PANEL] First admin account created: ${username}`);
                return;
            }

            if (!adminExists()) {
                sendJson(res, 409, { error: 'Complete first-time setup before signing in.' });
                return;
            }
            const ip = req.socket.remoteAddress || 'unknown';
            const attempts = getLoginLimit(ip);
            if (attempts.count >= 8) {
                sendJson(res, 429, { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' });
                return;
            }
            const admin = readAdmin();
            if (!admin || username !== admin.username || !verifyPassword(password, admin)) {
                attempts.count += 1;
                sendJson(res, 401, { error: 'Incorrect username or password.' });
                return;
            }
            loginAttempts.delete(ip);
            createSession(username, res);
            sendJson(res, 200, { ok: true });
            return;
        }

        if (pathname === '/' || pathname === '/qr') {
            if (!adminExists()) {
                res.writeHead(302, { Location: '/setup' });
                res.end();
                return;
            }
            if (!requestSession(req)) {
                res.writeHead(302, { Location: '/login' });
                res.end();
                return;
            }
            sendFile(res, 'dashboard.html', 'text/html; charset=utf-8');
            return;
        }

        const session = requestSession(req);
        if (!session) {
            if (pathname.startsWith('/api/')) {
                sendJson(res, 401, { error: 'Authentication required' });
            } else {
                res.writeHead(302, { Location: adminExists() ? '/login' : '/setup' });
                res.end();
            }
            return;
        }

        if (req.method === 'GET' && pathname === '/assets/app.css') {
            sendFile(res, 'app.css', 'text/css; charset=utf-8');
            return;
        }
        if (req.method === 'GET' && pathname === '/assets/app.js') {
            sendFile(res, 'app.js', 'application/javascript; charset=utf-8');
            return;
        }

        if (req.method === 'POST' && !sameOrigin(req)) {
            sendJson(res, 403, { error: 'Cross-origin request blocked' });
            return;
        }

        if (req.method === 'POST' && pathname === '/api/logout') {
            sessions.delete(session.token);
            clearSessionCookie(res);
            sendJson(res, 200, { ok: true });
            return;
        }

        if (req.method === 'GET' && pathname === '/api/status') {
            let activePairingCode = null;
            for (const [_, data] of pairingCodes) {
                if (Date.now() - data.timestamp < 300000) {
                    activePairingCode = data.code;
                    break;
                }
            }
            sendJson(res, 200, {
                status: botStatus,
                hasQR: !!latestQR,
                qr: latestQR,
                pairingCode: activePairingCode,
                prefix: global.BOT_PREFIX || '.',
                uptime: process.uptime(),
                timestamp: new Date().toISOString()
            });
            return;
        }

        if (req.method === 'GET' && pathname === '/api/plugins') {
            const pluginPath = path.join(__dirname, PLUGIN_FOLDER);
            const files = fs.existsSync(pluginPath)
                ? fs.readdirSync(pluginPath).filter(file => file.endsWith('.js')).sort((a, b) => a.localeCompare(b))
                : [];
            const plugins = files.map(file => {
                let name = path.basename(file, '.js');
                try {
                    const source = fs.readFileSync(path.join(pluginPath, file), 'utf8');
                    const match = source.match(/\bname\s*:\s*['"`]([^'"`]+)['"`]/);
                    if (match) name = match[1];
                } catch (_) {}
                return { file, name };
            });
            sendJson(res, 200, { total: plugins.length, plugins });
            return;
        }

        if (req.method === 'GET' && pathname === '/api/settings') {
            sendJson(res, 200, { prefix: global.BOT_PREFIX || '.' });
            return;
        }

        if (req.method === 'POST' && pathname === '/api/settings') {
            const body = await readBody(req);
            const prefix = String(body.prefix ?? '');
            if (!/^[^\s]{1,4}$/.test(prefix)) {
                sendJson(res, 400, { error: 'Prefix must be 1–4 non-space characters.' });
                return;
            }
            global.BOT_PREFIX = prefix;
            const configPath = path.join(__dirname, 'config.json');
            const existing = fs.existsSync(configPath)
                ? (() => { try { return JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (_) { return {}; } })()
                : {};
            existing.prefix = prefix;
            const tempPath = `${configPath}.tmp`;
            fs.writeFileSync(tempPath, JSON.stringify(existing, null, 2), { mode: 0o600 });
            fs.renameSync(tempPath, configPath);
            sendJson(res, 200, { ok: true, prefix });
            console.log(`[PANEL] Command prefix updated to: ${prefix}`);
            return;
        }

        if (req.method === 'POST' && pathname === '/api/pair') {
            const body = await readBody(req);
            const phoneNumber = String(body.phone || '').replace(/\D/g, '');
            if (!/^\d{10,15}$/.test(phoneNumber)) {
                sendJson(res, 400, { error: 'Enter a valid international phone number (10–15 digits).' });
                return;
            }
            if (!sock) {
                sendJson(res, 503, { error: 'WhatsApp is still starting. Wait a moment and try again.' });
                return;
            }
            if (botStatus === 'connected') {
                sendJson(res, 409, { error: 'A WhatsApp account is already connected to this bot instance.' });
                return;
            }
            const pairingCode = await sock.requestPairingCode(phoneNumber);
            pairingCodes.set(phoneNumber, { code: pairingCode, timestamp: Date.now() });
            console.log(`[PANEL] Pairing code requested for ${phoneNumber}`);
            sendJson(res, 200, { ok: true, pairingCode });
            return;
        }

        if (req.method === 'GET' && pathname === '/api/system') {
            const memory = process.memoryUsage();
            sendJson(res, 200, {
                nodeVersion: process.version,
                platform: `${process.platform} (${process.arch})`,
                memoryUsed: `${Math.round(memory.rss / 1024 / 1024)} MB`,
                uptime: process.uptime()
            });
            return;
        }

        sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
        console.error('[PANEL] Request error:', error);
        if (!res.headersSent) sendJson(res, 500, { error: error.message || 'Internal server error' });
        else res.destroy();
    }
});

server.listen(PORT, async () => {
    console.log(`CYBER PANDA MD V2 panel running at http://localhost:${PORT}`);
    console.log(`Session folder: ${path.resolve(AUTH_FOLDER)}`);
    if (!adminExists()) {
        firstRunSetupToken = crypto.randomBytes(24).toString('base64url');
        console.log('[PANEL] First-run setup token (enter this in the setup page):');
        console.log(firstRunSetupToken);
    }
    if (process.env.COOKIE_SECURE !== 'true') {
        console.warn('[SECURITY] COOKIE_SECURE is false. Set COOKIE_SECURE=true when serving the panel over HTTPS.');
    }
    await loadPrefix();
});

process.on('SIGINT', () => {
    console.log('\nShutting down gracefully...');
    if (presenceInterval) clearInterval(presenceInterval);
    process.exit(0);
});

process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection:', reason);
});
