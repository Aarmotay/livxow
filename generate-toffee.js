const fs = require('fs');

// আপনার পছন্দমতো ফোল্ডারের পাথ দিন
const folderPath = 'database/media';

// বিকল্প সোর্স: একটি ফেল করলে পরেরটি চেষ্টা করা হবে
const SOURCE_URLS = [
  'https://raw.githubusercontent.com/srhady/toffee-bd/refs/heads/main/toffee_playlist.m3u',
  'https://raw.githubusercontent.com/sm-monirulislam/Toffee-Auto-Update/refs/heads/main/toffee_playlist.m3u',
  'https://raw.githubusercontent.com/sohag1192/Toffee-Auto-Update-Playlist/refs/heads/main/toffee_OTT_Navigator.m3u'
];

function parseToffeePlaylist(m3uText) {
  const m3uTextNormalized = m3uText
    .replace(/(#EXTVLCOPT)/gi, '\n$1')
    .replace(/(#EXTHTTP)/gi, '\n$1')
    .replace(/}(https?:\/\/)/gi, '}\n$1');

  const lines = m3uTextNormalized.split(/\r?\n/);
  const m3u = ['#EXTM3U'];
  let currentExtinf = '';
  let ua = '';
  let cookie = '';
  let referer = '';
  let channelCount = 0;

  for (const raw of lines) {
    const line = raw.trim();

    if (!line || line.toUpperCase() === '#EXTM3U') continue;

    const vlcHeader = line.match(/^#EXTVLCOPT:http-([a-z-]+)=(.*)$/i);
    if (vlcHeader) {
      const name = vlcHeader[1].toLowerCase();
      const value = vlcHeader[2].trim();

      if (name === 'user-agent') ua = value;
      else if (name === 'referer' || name === 'referrer') referer = value;
      continue;
    }

    if (/^#EXTHTTP:/i.test(line)) {
      try {
        const headers = JSON.parse(line.slice(9).trim());
        if (headers && typeof headers === 'object') {
          for (const [name, value] of Object.entries(headers)) {
            if (value == null || !String(value).trim()) continue;

            const key = name.toLowerCase();
            if (key === 'cookie') cookie = String(value).trim();
            else if (key === 'user-agent') ua = String(value).trim();
            else if (key === 'referer' || key === 'referrer') referer = String(value).trim();
          }
        }
      } catch {}
      continue;
    }

    if (/^#EXTINF/i.test(line)) {
      currentExtinf = line;
      continue;
    }

    if (/^https?:\/\//i.test(line)) {
      const headerPairs = [];

      if (ua) headerPairs.push(`User-Agent=${ua}`);
      if (cookie) headerPairs.push(`Cookie=${cookie}`);
      if (referer) headerPairs.push(`Referer=${referer}`);

      if (currentExtinf) {
        m3u.push(currentExtinf);
        currentExtinf = '';
      }

      m3u.push(headerPairs.length ? `${line}|${headerPairs.join('&')}` : line);
      ua = '';
      cookie = '';
      referer = '';
      channelCount++;
    }
  }

  return { m3u, channelCount };
}

async function generateToffee() {
  let lastError = null;

  for (const sourceUrl of SOURCE_URLS) {
    try {
      const response = await fetch(sourceUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "*/*"
        },
        signal: AbortSignal.timeout(30000)
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch Toffee M3U: HTTP ${response.status}`);
      }

      const { m3u, channelCount } = parseToffeePlaylist(await response.text());
      if (channelCount === 0) {
        throw new Error('No channels found in Toffee M3U.');
      }

      // ফোল্ডার না থাকলে তৈরি করবে
      if (!fs.existsSync(folderPath)) {
        fs.mkdirSync(folderPath, { recursive: true });
      }

      // নির্দিষ্ট ফোল্ডারে ফাইল সেভ করবে
      fs.writeFileSync(`${folderPath}/toffee.m3u`, m3u.join('\n'));
      console.log(`Successfully generated ${folderPath}/toffee.m3u with ${channelCount} channels`);
      return;

    } catch (e) {
      lastError = e;
      console.warn(`Toffee source failed (${sourceUrl}): ${e.message}`);
    }
  }

  console.error("Error generating Toffee M3U:", lastError ? lastError.message : 'Unknown error');
  process.exit(1);
}

generateToffee();
