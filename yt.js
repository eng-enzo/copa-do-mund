// Serverless Function para Vercel (/api/yt?q=...)
// Busca até 8 IDs de videoclipes no YouTube (com fallback automático de query) sem precisar de API key.

const cache = new Map();

async function fetchIdsForQuery(query) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8'
    }
  });
  const html = await response.text();
  const matches = [...html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)];
  const ids = [];
  for (const m of matches) {
    if (!ids.includes(m[1])) {
      ids.push(m[1]);
      if (ids.length >= 8) break;
    }
  }
  return ids;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = (req.query?.q || '').toString().trim();
  if (!q) {
    return res.status(200).json({ videoId: null, videos: [] });
  }

  if (cache.has(q)) {
    const videos = cache.get(q);
    return res.status(200).json({ videoId: videos[0] || null, videos });
  }

  try {
    let unique = await fetchIdsForQuery(q);

    // Se vierem poucos resultados, faz busca complementar mais limpa (sem sufixos restritivos)
    if (unique.length < 4) {
      const cleanQ = q.replace(/\b(clipe oficial|official music video|official video|official audio|official mv|official)\b/gi, '').trim();
      if (cleanQ && cleanQ !== q) {
        const extra = await fetchIdsForQuery(cleanQ);
        for (const id of extra) {
          if (!unique.includes(id)) {
            unique.push(id);
            if (unique.length >= 8) break;
          }
        }
      }
    }

    if (unique.length > 0) cache.set(q, unique);
    return res.status(200).json({ videoId: unique[0] || null, videos: unique });
  } catch (_) {
    return res.status(200).json({ videoId: null, videos: [] });
  }
}
