// reader-layers.js — a page's text over its picture, as either reader engine shows it (app/js/reader.js, and the
// experimental one in src/reader-x/): a translation shown as text (translate-as-text: the translations over the
// page's clean background), or study mode's balloons (each one's original, revealed as its translation on a
// click, or both as text over the clean background). Built into a page's wrap (.page-wrap), sized by it
// (_syncLayerScale); `zones` (page modes): the page-turning areas under the balloons, one handler each.
import {
  studyPrefs, studyFor, _layerUrls, _clipInset, _buildStudyText, _buildStudySrc, _studySourceRect, _studyTranslationRect,
  _positionBubbleIndicator, _buildBubbleShape, _sharedShapes, _wireSelectableText, _sourceTextLang, _sniffSourceLang, _syncLayerScale,
} from './reader-study.js';
import { tagFeedback } from './feedback.js';
import { translationView } from './page-image.js';

let _mode = 'single';   // the reader's mode while a layer is built (a strip's pictures load lazily)

// ── Study mode: reveal translated bubbles one at a time over the clean original ──
function _mountTextBubble(box, b, idx, pageUrl, bgLayer, fgLayer, pg, srcOpts, hasPageBg) {
  const urls = hasPageBg ? null : _layerUrls(pageUrl);
  const hasBg = hasPageBg || !!urls?.bgUrl;
  if (hasBg && !hasPageBg) {
    const clip = _clipInset(b.region);
    const bg = document.createElement('img');
    bg.className = 'study-layer-img'; bg.src = urls.bgUrl;
    // Lazy loading would hold a page mode's patch back a frame even when already decoded.
    bg.decoding = 'async'; bg.loading = _mode === 'strip' ? 'lazy' : 'eager';
    bg.style.clipPath = clip; bg.style.webkitClipPath = clip;
    bgLayer.appendChild(bg);
  }
  const srcEl = _buildStudySrc(b, hasBg, pg, srcOpts);
  let trEl;
  if (studyPrefs().display !== 'text' && urls && urls.textUrls[idx]) {
    trEl = document.createElement('img');
    trEl.className = 'study-layer-img'; trEl.src = urls.textUrls[idx];
    trEl.decoding = 'async'; trEl.loading = 'lazy';
  } else {
    trEl = _buildStudyText(b, hasBg, pg && pg.w);
  }
  if (!srcEl && !trEl) return;
  const srcIsText = !!srcEl && srcEl.classList.contains('study-text');
  const trIsText  = !!trEl && trEl.classList.contains('study-text');
  const setState = (showTr) => {
    tagFeedback(box, idx, true, showTr ? 'translation' : 'ocr');
    tagFeedback(trEl, idx, showTr);
    tagFeedback(srcEl, idx, !showTr, 'ocr');
    const visibleIsText = showTr ? trIsText : srcIsText;
    const visibleRect = showTr ? _studyTranslationRect(b) : _studySourceRect(b);
    // DOM text owns its visible hover treatment. Keep the broader replacement region beneath it
    // as an invisible pointer/click target for the empty area surrounding the text itself. (A
    // bubble with a shape hovers and clicks on the shape instead, text included.)
    _positionBubbleIndicator(box, visibleIsText ? (b.region || visibleRect) : visibleRect);
    if (srcEl) srcEl.style.display = showTr ? 'none' : '';
    if (trEl)  trEl.style.display  = showTr ? '' : 'none';
    box.classList.toggle('revealed', showTr && !!srcEl);
    box.classList.toggle('text-revealed', showTr ? trIsText : srcIsText);
  };
  if (srcEl) fgLayer.appendChild(srcEl);
  if (trEl)  fgLayer.appendChild(trEl);

  // Incomplete OCR records can contain only one side. Keep that side visible and static instead
  // of cycling to a blank state or trapping Escape in a permanent "revealed" state.
  if (!srcEl || !trEl) {
    setState(!!trEl);
    box.classList.remove('revealed');
    if (!(srcIsText || trIsText)) { box.style.pointerEvents = 'none'; box.classList.remove('shape-hit'); }
    return;
  }

  _wireSelectableText(srcEl, () => setState(true));
  _wireSelectableText(trEl,  () => setState(false));
  box.addEventListener('click', (e) => {
    e.stopPropagation();
    setState(!box.classList.contains('revealed'));
  });
  setState(false);
  box._reset = () => setState(false);
}

// Reveal/hide one bubble when the ORIGINAL displays as the untouched page (original-as-text
// mounts everything up front in _mountTextBubble instead). The shared bg is clipped to the
// bubble's region (covering the Japanese + the full English) into the bg sub-layer (below);
// the bubble's OWN full-page text PNG goes unclipped into the fg sub-layer (above). Both are
// the page at 100% of the wrap, so they stay pixel-aligned at any zoom, the text is never
// cropped, and overlapping bubbles never let one's background cover another's text. The
// translation shows as DOM text instead when set so (Settings → Reader) or when the bubble
// has no stored text PNG.
function _toggleBubble(e, box, b, idx, pageUrl, bgLayer, fgLayer) {
  e.stopPropagation();
  const on = box.classList.toggle('revealed');
  tagFeedback(box, idx, true, on ? 'translation' : 'original');
  _positionBubbleIndicator(box, on ? _studyTranslationRect(b) : _studySourceRect(b));
  if (on) {
    if (!box._layers) {
      const study = studyFor(pageUrl);
      const urls = _layerUrls(pageUrl);
      const els = [];
      if (urls && urls.bgUrl) {
        const clip = _clipInset(b.region);
        const bg = document.createElement('img');
        bg.className = 'study-layer-img'; bg.src = urls.bgUrl;
        bg.style.clipPath = clip; bg.style.webkitClipPath = clip;
        bgLayer.appendChild(bg); els.push(bg);
      }
      const asText = studyPrefs().display === 'text' || !(urls && urls.textUrls[idx]);
      if (asText) {
        const wrap = fgLayer.closest('.page-wrap');
        const pageW = (study && study.page && study.page.w) ||
                      (wrap && wrap.querySelector('img')?.naturalWidth) || 0;
        const tx = _buildStudyText(b, !!(urls && urls.bgUrl), pageW);
        if (!tx) {
          els.forEach(el => el.remove());
          box.classList.remove('revealed');
          tagFeedback(box, idx, true, 'original');
          _positionBubbleIndicator(box, _studySourceRect(b));
          return;
        }
        _wireSelectableText(tx, () => box.click());
        tagFeedback(tx, idx);
        fgLayer.appendChild(tx); els.push(tx);
      } else {
        const tx = document.createElement('img');
        tx.className = 'study-layer-img'; tx.src = urls.textUrls[idx];
        tagFeedback(tx, idx);
        fgLayer.appendChild(tx); els.push(tx);
      }
      if (!els.length) {
        box.classList.remove('revealed');
        tagFeedback(box, idx, true, 'original');
        _positionBubbleIndicator(box, _studySourceRect(b));
        return;
      }
      box._layers = els;
      box._isText = asText;
    } else {
      box._layers.forEach(el => { el.style.display = ''; });
    }
    if (box._isText) {
      box.classList.add('text-revealed');
      _positionBubbleIndicator(box, b.region || _studyTranslationRect(b));
    }
  } else if (box._layers) {
    box._layers.forEach(el => { el.style.display = 'none'; });
    box.classList.remove('text-revealed');
  }
}


// Set the source language when metadata or the OCR'd text identifies Japanese or Chinese so the
// browser chooses the appropriate Han glyph forms. Furigana remains Japanese-only.
function _renderTranslateTextLayer(wrap, pageUrl, translateDisplay, fallbackW) {
  const study = studyFor(pageUrl);
  if (!study) return;
  const { overlay } = translationView(study, translateDisplay);
  if (!overlay) return;
  const pageW = (study.page && study.page.w) || wrap.querySelector('img')?.naturalWidth || fallbackW;
  let texts;
  if (overlay === 'images') {
    // The page kept as its study layers: every balloon's text layer over the background is the page.
    const urls = _layerUrls(pageUrl);
    texts = (urls?.textUrls || []).filter(Boolean).map(src => {
      const img = document.createElement('img');
      img.className = 'study-layer-img'; img.src = src; img.alt = ''; img.decoding = 'async'; img.draggable = false;
      return img;
    });
  } else {
    texts = study.bubbles.map(b => _buildStudyText(b, true, pageW)).filter(Boolean);
    texts.forEach(el => el.classList.add('plain'));
  }
  if (!texts.length) return;
  const layer = document.createElement('div');
  layer.className = 'bubble-layer';
  const fgLayer = document.createElement('div');
  fgLayer.className = 'bubble-fg';
  for (const el of texts) fgLayer.appendChild(el);
  layer.appendChild(fgLayer);
  _syncLayerScale(layer, wrap, pageW);
  wrap.appendChild(layer);
}


// Build one page's overlay: a bg sub-layer, a text sub-layer, and the clickable boxes on top.
// Each hover/click indicator follows whichever source or translation region is currently visible
// and is positioned by page fraction (percent), so it tracks zoom/resize with no recompute.
export function buildPageLayer(wrap, pageUrl, { study: studyView, translateDisplay, mode, srcMeta = null, zones = null, pageW: fallbackW = 0, cleanPageDrawn = false }) {
  _mode = mode;
  if (!studyView) { _renderTranslateTextLayer(wrap, pageUrl, translateDisplay, fallbackW); return; }
  const study = studyFor(pageUrl);
  const hasBubbles = !!study && Array.isArray(study.bubbles) && study.bubbles.length > 0;
  if (!hasBubbles && mode === 'strip') return;
  const layer = document.createElement('div');
  layer.className = 'bubble-layer';
  const bgLayer = document.createElement('div'); bgLayer.className = 'bubble-bg';
  const fgLayer = document.createElement('div'); fgLayer.className = 'bubble-fg';
  layer.appendChild(bgLayer);
  layer.appendChild(fgLayer);
  const pageW = (study?.page && study.page.w) || wrap.querySelector('img')?.naturalWidth || fallbackW;
  _syncLayerScale(layer, wrap, pageW);
  // Page-flip zones under the bubbles (page modes only): click a bubble to reveal it, click
  // anywhere else on the page to turn the page — restoring the side-click navigation that the
  // fixed click-zones provide outside study mode. Strip mode scrolls instead.
  if (zones) {
    const nav = document.createElement('div'); nav.className = 'bubble-nav';
    for (const handler of zones) { const z = document.createElement('div'); z.addEventListener('click', handler); nav.append(z); }
    layer.appendChild(nav);
  }
  if (!hasBubbles) { wrap.appendChild(layer); return; }
  // Original-as-text mounts every bubble open on its original text; original-as-image keeps
  // the untouched page and the click-to-reveal flow.
  // Original-as-text sits on the page's clean background; a page without one shows its original.
  const origText = studyPrefs().original === 'text' && !!study.bg;
  const srcLang = origText ? (_sourceTextLang(srcMeta) || _sniffSourceLang(study.bubbles)) : '';
  const srcOpts = { lang: srcLang, furi: studyPrefs().furigana && srcLang === 'ja' };
  // When both sides are selectable text, the cleaned Study image is the page background. One
  // full-page layer is both cheaper and more accurate than stacking one clipped copy per bubble.
  // A renderer already drawing the clean image needs only the interactive text.
  const urls = origText && !cleanPageDrawn && studyPrefs().display === 'text' ? _layerUrls(pageUrl) : null;
  const hasPageBg = cleanPageDrawn || !!urls?.bgUrl;
  if (urls?.bgUrl) {
    const bg = document.createElement('img');
    bg.className = 'study-layer-img study-page-bg';
    bg.src = urls.bgUrl;
    bg.alt = '';
    bg.decoding = 'async';
    bg.draggable = false;
    bgLayer.appendChild(bg);
  }
  // A bubble with a renderer shape hovers as that outline and clicks inside it, whether it shows
  // its original or its translation; one given the very same area as another text keeps its
  // region as the click target.
  const sharedShapes = _sharedShapes(study.bubbles);
  study.bubbles.forEach((b, i) => {
    const box = document.createElement('div');
    box.className   = 'bubble-box';
    const shape = _buildBubbleShape(b);
    if (shape) {
      box.appendChild(shape);
      box.classList.add('shaped');
      if (!sharedShapes.has(b)) box.classList.add('shape-hit');
    }
    tagFeedback(box, i, true, 'original');
    _positionBubbleIndicator(box, _studySourceRect(b));
    if (origText) {
      _mountTextBubble(box, b, i, pageUrl, bgLayer, fgLayer, (study.page || { w: pageW }), srcOpts, hasPageBg);
    } else {
      box.addEventListener('click', (e) => _toggleBubble(e, box, b, i, pageUrl, bgLayer, fgLayer));
      box._reset = () => {
        box.classList.remove('revealed', 'text-revealed');
        tagFeedback(box, i, true, 'original');
        (box._layers || []).forEach(el => { el.style.display = 'none'; });
        _positionBubbleIndicator(box, _studySourceRect(b));
      };
    }
    layer.appendChild(box);
  });
  wrap.appendChild(layer);
}
