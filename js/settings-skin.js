/* Settings, light look: header with back / Close, round profile photo, a small
   pill of three quick actions, then rounded category cards.

   settings.js already renders exactly this structure (it was just painted as
   dark glass by reference-ui.css), so this is a style-only skin. Everything is
   scoped to #side .settings-screen, which beats the old glass rules without
   !important. Colours follow the app theme, so dark mode gets the same layout.

   Sizes are in "u", one pixel of a 942px-wide artboard (see .settings-screen). */
import { MOTION, ensureMotion, enter, stagger, whenAttached } from './motion.js';

const U = n => `calc(var(--u)*${n})`;
const SOFT_SHADOW = 'rgb(0 0 0/.16)';

const CSS = `
#side:has(> .settings-screen){padding:0;color:var(--r-ink,#08080a);background:var(--r-sheet,#fff);overflow-y:auto}

#side .settings-screen{
  --ss-bg:var(--r-sheet,#fff);--ss-ink:var(--r-ink,#08080a);--ss-sub:var(--r-sub,#555);--ss-line:var(--r-line,#e5e5e5);--ss-soft:var(--r-soft,#f4f4f4);
  color-scheme:normal;
  --surface:inherit;--bg:inherit;--sunken:inherit;--ink:inherit;--ink-2:inherit;--ink-3:inherit;--line:inherit;--line-soft:inherit;
  --accent:inherit;--accent-strong:inherit;--accent-quiet:inherit;--on-accent:inherit;--danger:inherit;
  container-type:inline-size;--u:calc(100cqw/942);max-width:520px;margin:0 auto;padding:0;min-height:100%;
  color:var(--ss-ink);font-family:var(--r-font,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif)}

/* controls inside an opened category */
#side .settings-screen :is(.btn,input,select,textarea){border:1.5px solid var(--ss-line);border-radius:16px;
  background:var(--ss-soft);color:var(--ss-ink);box-shadow:none}
#side .settings-screen .btn.primary{background:var(--accent);border-color:transparent;color:var(--on-accent)}
#side .settings-screen .btn.danger{background:#e5251f14;border-color:#e5251f33;color:#d8261f}
#side .settings-screen option{background:var(--ss-bg);color:var(--ss-ink)}

/* header */
#side .settings-screen .side-head{display:flex;align-items:center;gap:${U(36)};background:none;border:0;
  padding:calc(env(safe-area-inset-top,0px) + ${U(24)}) ${U(28)} 0}
#side .settings-screen .side-head h3{flex:1;margin:0;font-size:max(20px,${U(44)});font-weight:700;letter-spacing:-.01em;
  color:var(--ss-ink);-webkit-text-fill-color:currentColor;background:none}
#side .settings-screen .set-back,
#side .settings-screen .side-head .btn{display:grid;place-items:center;padding:0;border:1.5px solid var(--ss-line);
  background:var(--ss-soft);color:var(--ss-ink);box-shadow:0 ${U(8)} ${U(22)} -${U(10)} ${SOFT_SHADOW}}
#side .settings-screen .set-back{width:max(38px,${U(86)});height:max(38px,${U(86)});min-width:0;border-radius:50%}
#side .settings-screen .set-back svg{width:max(18px,${U(34)});height:max(18px,${U(34)});stroke-width:2.6}
#side .settings-screen .side-head .btn{height:max(34px,${U(83)});min-height:0;padding:0 max(16px,${U(30)});border-radius:99px;
  font-size:max(14px,${U(27)});font-weight:500}

/* profile */
#side .settings-screen .info-hero{display:grid;justify-items:center;gap:0;margin-top:${U(41)};padding:0 ${U(28)};
  background:none;border:0;box-shadow:none}
#side .settings-screen .hero-face{width:${U(197)};height:${U(197)};box-sizing:border-box;padding:${U(8)};overflow:hidden;
  border:1.5px solid var(--ss-line);border-radius:50%;background:var(--ss-bg);
  box-shadow:0 ${U(14)} ${U(34)} -${U(14)} ${SOFT_SHADOW}}
#side .settings-screen .hero-face img{display:block;width:100%;height:100%;border-radius:50%;object-fit:cover}
#side .settings-screen .hero-cam{display:none}
#side .settings-screen .info-hero b{margin-top:${U(26)};font-size:max(22px,${U(47)});font-weight:700;line-height:1.15;color:var(--ss-ink);
  -webkit-text-fill-color:currentColor;background:none}
#side .settings-screen .info-hero small{margin-top:${U(10)};font-size:max(14px,${U(27)});color:var(--ss-sub);text-align:center;overflow-wrap:anywhere}
#side .settings-screen .hero-acts{display:flex;align-items:center;gap:0;margin-top:${U(22)};padding:${U(8)} ${U(14)};
  border:1.5px solid var(--ss-line);border-radius:99px;background:var(--ss-bg);
  box-shadow:0 ${U(12)} ${U(30)} -${U(14)} ${SOFT_SHADOW}}
#side .settings-screen .hero-acts .btn{position:relative;flex:none;display:grid;place-items:center;gap:0;margin:0;padding:0;
  width:max(34px,${U(66)});height:max(34px,${U(66)});min-height:0;border:0;border-radius:50%;background:var(--ss-soft);
  box-shadow:none;font-size:0}
#side .settings-screen .hero-acts .btn + .btn{margin-left:${U(49)}}
#side .settings-screen .hero-acts .btn::before{content:none}
#side .settings-screen .hero-acts .btn svg{width:max(18px,${U(38)});height:max(18px,${U(38)});margin:0}

/* categories */
#side .settings-screen .cat-list{display:grid;gap:${U(18)};margin:${U(57)} 0 0;padding:0 ${U(28)} ${U(80)};
  background:none;border:0;box-shadow:none}
#side .settings-screen .cat-item{overflow:hidden;border:1.5px solid var(--ss-line);border-radius:max(24px,${U(56)});
  background:var(--ss-bg);box-shadow:0 ${U(10)} ${U(28)} -${U(16)} ${SOFT_SHADOW};backdrop-filter:none;-webkit-backdrop-filter:none}
#side .settings-screen .cat-item.is-open{border-radius:max(22px,${U(44)})}
#side .settings-screen .cat-row{display:flex;align-items:center;gap:${U(44)};width:100%;box-sizing:border-box;
  min-height:max(56px,${U(112)});padding:0 ${U(34)} 0 ${U(44)};background:none;color:var(--ss-ink);text-align:left}
#side .settings-screen .cat-icon{flex:none;display:grid;place-items:center;width:max(24px,${U(50)});height:max(24px,${U(50)});
  border-radius:0;background:none!important;color:var(--ss-ink);box-shadow:none}
#side .settings-screen .cat-icon svg{width:100%;height:100%;stroke-width:1.8}
#side .settings-screen .cat-row-main{flex:1;min-width:0}
#side .settings-screen .cat-row-main b{display:block;font-size:max(16px,${U(29.5)});font-weight:500;line-height:1.25;color:var(--ss-ink)}
#side .settings-screen .cat-row-main small{display:block;margin-top:${U(4)};font-size:max(12px,${U(23.5)});line-height:1.3;color:var(--ss-sub)}
#side .settings-screen .cat-chevron{flex:none;width:max(14px,${U(30)});height:max(14px,${U(30)});color:var(--ss-sub);stroke-width:2.4}
#side .settings-screen .cat-body-inner:not(:empty){padding:${U(10)} ${U(28)} ${U(30)};background:none;
  border-top:1.5px solid var(--ss-line)}

/* motion: transforms, opacity and colour only */
#side .settings-screen :is(.set-back,.side-head .btn,.hero-acts .btn){
  transition:transform var(--mo-fast) var(--mo-ease),background-color var(--mo-fast) var(--mo-ease)}
#side .settings-screen :is(.set-back,.side-head .btn,.hero-acts .btn):active{transform:scale(.94)}
#side .settings-screen .hero-face{transition:transform var(--mo-fast) var(--mo-ease)}
#side .settings-screen .hero-face:active{transform:scale(.97)}

#side .settings-screen .cat-item{transition:border-radius var(--mo-base) var(--mo-ease),box-shadow var(--mo-base) var(--mo-ease)}
#side .settings-screen .cat-row{transition:background-color var(--mo-fast) var(--mo-ease)}
#side .settings-screen .cat-row:active{background:var(--ss-soft);transition-delay:60ms}
#side .settings-screen .cat-chevron{transition:transform var(--mo-base) var(--mo-ease)}
/* the opened category eases in as soon as the card opens (fires on the class change, not on re-renders) */
#side .settings-screen .cat-item.is-open .cat-body-inner:not(:empty){animation:mo-drop var(--mo-base) var(--mo-ease-out) backwards}

/* controls inside an opened category */
#side .settings-screen :is(.btn,input,select,textarea){
  transition:transform var(--mo-fast) var(--mo-ease),background-color var(--mo-fast) var(--mo-ease),border-color var(--mo-fast) var(--mo-ease),opacity var(--mo-fast) var(--mo-ease)}
#side .settings-screen .btn:active{transform:scale(.97)}
#side .settings-screen :is(input,select,textarea):focus{border-color:var(--accent)}

/* reference proportions: round header buttons, three separate actions, pill cards with icon discs */
#side .settings-screen .side-head{padding-left:${U(50)};padding-right:${U(47)}}
#side .settings-screen .side-head h3{font-size:max(22px,${U(56)});font-weight:800}
#side .settings-screen .set-back{width:max(40px,${U(97)});height:max(40px,${U(97)})}
#side .settings-screen .side-head .btn{height:max(40px,${U(97)});min-width:${U(146)};font-size:max(14px,${U(33)});font-weight:700}
#side .settings-screen .info-hero{margin-top:${U(25)}}
#side .settings-screen .hero-face{width:${U(237)};height:${U(237)}}
#side .settings-screen .info-hero b{margin-top:${U(34)};font-size:max(22px,${U(51)});font-weight:800}
#side .settings-screen .info-hero small{font-size:max(13px,${U(30)})}
#side .settings-screen .hero-acts{gap:${U(34)};margin-top:${U(26)};padding:0;border:0;background:none;box-shadow:none}
#side .settings-screen .hero-acts .btn{width:max(40px,${U(97)});height:max(40px,${U(97)});border:1.5px solid var(--ss-line);
  box-shadow:0 ${U(8)} ${U(22)} -${U(10)} ${SOFT_SHADOW}}
#side .settings-screen .hero-acts .btn + .btn{margin-left:0}
#side .settings-screen .hero-acts .btn svg{width:max(19px,${U(48)});height:max(19px,${U(48)});stroke-width:2}
#side .settings-screen .cat-list{gap:${U(20)};margin-top:${U(50)}}
#side .settings-screen .cat-item{border-radius:999px}
#side .settings-screen .cat-item.is-open{border-radius:max(22px,${U(44)})}
#side .settings-screen .cat-row{min-height:max(56px,${U(129)});padding:0 ${U(40)} 0 ${U(37)};gap:${U(40)}}
#side .settings-screen .cat-icon{width:max(38px,${U(90)});height:max(38px,${U(90)});border-radius:50%;background:var(--ss-soft)!important}
#side .settings-screen .cat-icon svg{width:max(21px,${U(52)});height:max(21px,${U(52)});stroke-width:2}
#side .settings-screen .cat-row-main b{font-size:max(15px,${U(35)});font-weight:700}
#side .settings-screen .cat-row-main small{font-size:max(11px,${U(27)})}
#side .settings-screen .cat-chevron{color:var(--ss-ink);stroke-width:2.8}
#side .settings-screen .hero-acts .btn{place-content:center}
#side .settings-screen :is(.set-back,.hero-acts .btn,.cat-icon) svg,
#side .settings-screen .cat-chevron{width:max(24px,${U(67)});height:max(24px,${U(67)})}
#side .settings-screen .cat-chevron{margin:0 ${U(-18)}}
#side .settings-screen .cat-row-main small{white-space:normal;overflow:visible}
#side .settings-screen .cat-item{box-shadow:0 ${U(8)} ${U(24)} -${U(8)} ${SOFT_SHADOW}}
`;

/* Settings is built by settings.js, which this skin does not touch. Instead of
   editing it, watch #side: the moment a .settings-screen appears where there was
   none, slide it in and stagger its blocks. A re-render while it is already open
   is swapped silently, so changing a setting never makes the page flash. */
let watching = false;
function watchEntrance() {
  if (watching) return;
  const side = document.getElementById('side');
  if (!side || typeof MutationObserver !== 'function') return;
  watching = true;
  let present = false;
  const scan = () => {
    const el = side.querySelector(':scope > .settings-screen');
    if (el && !present) {
      whenAttached(el, () => {
        enter(side, { x: 18, y: 0, duration: MOTION.screen });
        stagger(el.querySelectorAll(':scope > .side-head, :scope > .info-hero, :scope .cat-item'),
          { y: 8, step: 24, max: 8, delay: 40, duration: MOTION.base });
      });
    }
    present = !!el;
  };
  new MutationObserver(scan).observe(side, { childList: true });
  scan();
}

export function applySettingsSkin() {
  ensureMotion();
  watchEntrance();
  if (document.getElementById('ss-css')) return;
  const s = document.createElement('style');
  s.id = 'ss-css';
  s.textContent = CSS;
  document.head.append(s);
}
