// CYBER PANDA MD configuration. Keep secrets in .env; never commit them.
require('dotenv').config();
const ownerNumbers = (process.env.OWNER_NUMBERS || '').split(',').map(v => v.trim().replace(/\D/g, '')).filter(v => v.length >= 8 && v.length <= 15);
global.sessionid = ''; // Remote third-party session retrieval is disabled.
global.BOT_PREFIX = process.env.BOT_PREFIX || '.';
global.owners = ownerNumbers.map(number => `${number}@s.whatsapp.net`);
global.dev = []; // No third-party developer IDs are silently added.
global.menuImage = process.env.MENU_IMAGE || '';
global.ownerName = process.env.OWNER_NAME || 'CYBER PANDA MD';
