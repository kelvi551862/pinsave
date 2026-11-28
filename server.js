const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};

app.post('/api/fetch', async (req, res) => {
  try {
    let { url } = req.body;
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'Please paste a valid Pinterest link.' });
    }

    url = url.trim();
    if (!url.includes('pinterest.') && !url.includes('pin.it')) {
      return res.status(400).json({ error: 'Invalid URL. Please enter a Pinterest or pin.it link.' });
    }

    const response = await axios.get(url, {
      headers: HEADERS,
      maxRedirects: 5,
      timeout: 15000,
    });

    const html = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    const $ = cheerio.load(html);

    const title =
      $('meta[property="og:title"]').attr('content') ||
      $('title').text() ||
      'Pinterest HD Media';

    let videoUrl = null;
    let imageUrl = null;

    // 1. Check scripts/JSON for highest-resolution MP4 video & original image
    $('script').each((_, el) => {
      const scriptText = $(el).html() || '';

      const mp4Matches = scriptText.match(/https:\/\/v1\.pinimg\.com\/videos\/[^"'\s\\]+\.mp4/g);
      if (mp4Matches && mp4Matches.length > 0) {
        const hdMatch =
          mp4Matches.find((u) => u.includes('720p')) ||
          mp4Matches.find((u) => u.includes('expMp4')) ||
          mp4Matches[0];
        videoUrl = hdMatch.replace(/\\u002F/g, '/');
      }

      const origImgMatches = scriptText.match(
        /https:\/\/i\.pinimg\.com\/originals\/[^"'\s\\]+\.(jpg|jpeg|png|webp)/gi
      );
      if (origImgMatches && origImgMatches.length > 0 && !imageUrl) {
        imageUrl = origImgMatches[0].replace(/\\u002F/g, '/');
      }
    });

    // 2. Fallback to OpenGraph tags (ignoring generic Pinterest share image)
    if (!videoUrl) {
      const ogVideo =
        $('meta[property="og:video:secure_url"]').attr('content') ||
        $('meta[property="og:video"]').attr('content');
      if (ogVideo && ogVideo.endsWith('.mp4')) {
        videoUrl = ogVideo;
      }
    }

    if (!imageUrl) {
      const ogImage = $('meta[property="og:image"]').attr('content');
      if (ogImage && !ogImage.includes('facebook_share_image')) {
        imageUrl = ogImage.replace(/\/\d+x\//, '/originals/');
      }
    }

    if (!videoUrl && !imageUrl) {
      return res.status(404).json({
        error: 'Could not extract real Pin media from this link. Try opening the Pin in your browser and copying its full pinterest.com/pin/... URL.',
      });
    }

    return res.json({
      title: title.replace(' | Pinterest', '').trim(),
      type: videoUrl ? 'video' : 'image',
      mediaUrl: videoUrl || imageUrl,
      thumbnail: imageUrl || '',
      quality: videoUrl ? 'HD MP4 (720p/1080p)' : 'Original HD',
    });
  } catch (err) {
    console.error('Fetch error:', err.message);
    return res.status(500).json({
      error: 'Failed to fetch Pin. Check the link and try again.',
    });
  }
});

// Allow i.pinimg.com, v1.pinimg.com, and s.pinimg.com in download proxy
app.get('/api/download', async (req, res) => {
  try {
    const fileUrl = req.query.url;
    const type = req.query.type === 'video' ? 'video' : 'image';

    const allowedPrefixes = [
      'https://v1.pinimg.com/',
      'https://i.pinimg.com/',
      'https://s.pinimg.com/',
    ];

    if (!fileUrl || !allowedPrefixes.some((prefix) => fileUrl.startsWith(prefix))) {
      return res.status(400).send('Invalid media source.');
    }

    const cleanPath = fileUrl.split('?')[0];
    const ext = type === 'video' ? 'mp4' : cleanPath.split('.').pop() || 'jpg';
    const filename = `PinSave_HD_${Date.now()}.${ext}`;

    const streamResponse = await axios.get(fileUrl, {
      responseType: 'stream',
      headers: HEADERS,
      timeout: 20000,
    });

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader(
      'Content-Type',
      streamResponse.headers['content-type'] || (type === 'video' ? 'video/mp4' : 'image/jpeg')
    );

    streamResponse.data.pipe(res);
  } catch (err) {
    console.error('Download proxy error:', err.message);
    res.status(500).send('Error downloading file.');
  }
});

app.listen(PORT, () => {
  console.log(`PinSave server running on http://localhost:${PORT}`);
});
