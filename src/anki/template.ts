const pronunciationControls = [
  '<div class="pronunciations">{{发音点播}}</div>',
  `<script>
(() => {
  for (const ipa of document.querySelectorAll('.phonetics span')) {
    ipa.textContent = ipa.textContent.replace(/^([美英])音(?= )/, '$1');
  }
  for (const group of document.querySelectorAll('.pronunciations')) {
    const labels = Array.from(group.querySelectorAll('label'));
    const recordings = group.querySelectorAll('audio');
    for (const accent of ['美', '英']) {
      const label = labels.find(node => node.textContent.trim().startsWith(accent)) || document.createElement('label');
      if (label.querySelector('.g2a-play')) continue;
      const audio = label.querySelector('audio');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'g2a-play';
      button.setAttribute('aria-label', '播放' + accent);
      button.disabled = true;
      label.replaceChildren(accent, button);
      if (audio) {
        audio.hidden = true;
        label.appendChild(audio);
        button.disabled = audio.readyState < 3;
        audio.addEventListener('canplay', () => { button.disabled = false; });
        audio.addEventListener('error', () => { button.disabled = true; });
        audio.preload = 'auto';
        if (audio.readyState === 0) audio.load();
        button.addEventListener('click', () => {
          for (const recording of recordings) recording.pause();
          audio.currentTime = 0;
          audio.play().catch(() => { button.disabled = true; });
        });
      }
      group.appendChild(label);
    }
  }
})();
</script>`,
].join('\n')

const headword = '<div class="headword">{{单词}}</div>'

export const frontTemplate = [
  headword,
  pronunciationControls,
  '<div class="auto-pronunciation">{{美音音频}}</div>',
].join('\n')

export const backTemplate = [
  headword,
  '{{#音标}}<div class="phonetics">{{音标}}</div>{{/音标}}',
  pronunciationControls,
  '<hr class="card-separator">',
  '{{释义与例句}}',
  '{{#词形}}<section class="forms"><div class="label">相关</div>{{词形}}</section><hr class="card-separator">{{/词形}}',
  '{{#原句}}<div class="original">{{原句}}</div>{{/原句}}',
  '{{#来源}}<div class="source">{{来源}}</div>{{/来源}}',
].join('\n')

export const cardStyles = `
.card { font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; text-align: left; overflow-wrap: anywhere; }
.headword { padding: 8px 4px; text-align: center; font-size: 28px; line-height: 1.25; letter-spacing: -.02em; font-weight: 600; }
.phonetics { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 12px; font-size: 14px; opacity: .7; }
.pronunciations { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px 16px; margin: 4px 0 12px; }
.auto-pronunciation { display: none; }
.pronunciations label { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; }
.pronunciations audio { width: 155px; height: 30px; }
.pronunciations [hidden] { display: none !important; }
.g2a-play { display: inline-grid; place-items: center; box-sizing: border-box; width: 27px; height: 27px;
  padding: 0; border: 1px solid #c9dddb; border-radius: 50%; background: #d9eae9; color: #0f766e; cursor: pointer; }
.g2a-play:disabled { opacity: .48; cursor: default; }
.g2a-play::after { content: ''; width: 0; height: 0; margin-left: 2px; border-left: 8px solid currentColor;
  border-top: 5px solid transparent; border-bottom: 5px solid transparent; }
.g2a-play:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.label { margin: 0 0 4px; font-size: 11px; letter-spacing: .08em; opacity: .65; }
.sense { margin: 0 0 14px; padding-bottom: 12px; border-bottom: 1px solid rgba(128, 128, 128, .28); }
.sense p { margin: 0 0 10px; }
.sense p:last-child { margin-bottom: 0; }
.sense blockquote { margin: 0 0 6px; padding-left: 10px; border-left: 2px solid rgba(128, 128, 128, .42); }
.translation { font-size: .9em; opacity: .76; }
.forms { margin-bottom: 14px; }
.card-separator { border: 0; border-top: 1px solid rgba(128, 128, 128, .38); margin: 12px 0; }
.original { margin: 10px 0 6px; font-size: 14px; font-style: italic; }
.original mark { color: inherit; background: rgba(162, 200, 107, .35); }
.source { font-size: 13px; }
.source a { color: inherit; text-decoration: none; border-bottom: 1px solid currentColor; opacity: .72; }
`.trim()
