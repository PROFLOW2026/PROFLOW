import { THEME_COOKIE_NAME, DEFAULT_THEME_PREFERENCE } from './config';
import { STYLE_COOKIE_NAME, DEFAULT_STYLE_PREFERENCE } from './style/config';
import { DESIGN_COOKIE_NAME, DEFAULT_DESIGN_PREFERENCE } from './design/config';
import { DS_COOKIE_NAME, isDsFlagEnabled } from './ds/resolve';

/**
 * Inline script applied before first paint to avoid theme and style flash.
 * Reads the same cookies the server uses.
 */
export function ThemeBootScript() {
  const dsFlag = isDsFlagEnabled() ? 'true' : 'false';
  const script = `(function(){try{function read(k){var m=document.cookie.match(new RegExp('(?:^|; )'+k+'=([^;]*)'));return m?decodeURIComponent(m[1]):'';}var tk=${JSON.stringify(THEME_COOKIE_NAME)};var sk=${JSON.stringify(STYLE_COOKIE_NAME)};var dk=${JSON.stringify(DESIGN_COOKIE_NAME)};var p=read(tk)||${JSON.stringify(DEFAULT_THEME_PREFERENCE)};if(p!=='light'&&p!=='dark'&&p!=='system')p=${JSON.stringify(DEFAULT_THEME_PREFERENCE)};var s=read(sk)||${JSON.stringify(DEFAULT_STYLE_PREFERENCE)};if(s!=='classic'&&s!=='modern'&&s!=='premium')s=${JSON.stringify(DEFAULT_STYLE_PREFERENCE)};var g=read(dk)||${JSON.stringify(DEFAULT_DESIGN_PREFERENCE)};if(g!=='current'&&g!=='v9'&&g!=='v10')g=${JSON.stringify(DEFAULT_DESIGN_PREFERENCE)};var d=p==='dark'||(p==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.classList.toggle('dark',d);r.style.colorScheme=d?'dark':'light';r.dataset.pfTheme=p;r.dataset.pfResolvedTheme=d?'dark':'light';r.dataset.pfStyle=s;r.dataset.pfDesign=g;var colors={classic:{light:'#0f766e',dark:'#151d2b'},modern:{light:'#ffffff',dark:'#161d25'},premium:{light:'#eef0f1',dark:'#0c1012'}};var tc=(colors[s]||colors.classic)[d?'dark':'light'];if(p!=='system'){var el=document.querySelector('meta[name="theme-color"]:not([media])');if(!el){el=document.createElement('meta');el.name='theme-color';document.head.appendChild(el);}el.content=tc;}var flag=${dsFlag};var raw=read(${JSON.stringify(DS_COOKIE_NAME)});var ds=(!flag||(raw!=='a'&&raw!=='b'&&raw!=='c'))?'off':raw;r.dataset.pfDs=ds;var href=ds==='off'?'':('/theme/ds/'+ds+'.css');function dropExtra(keep){document.querySelectorAll('link[data-pf-ds-sheet]').forEach(function(n){if(n!==keep)n.remove();});}var head=document.head||document.documentElement;var link=document.querySelector('link[data-pf-ds-sheet]');if(!href){dropExtra(null);return;}if(link){if(link.getAttribute('href')!==href)link.setAttribute('href',href);if(link.getAttribute('data-pf-ds-sheet')!==ds)link.setAttribute('data-pf-ds-sheet',ds);head.appendChild(link);dropExtra(link);return;}var sheet=document.createElement('link');sheet.rel='stylesheet';sheet.href=href;sheet.setAttribute('data-pf-ds-sheet',ds);head.appendChild(sheet);dropExtra(sheet);}catch(e){}})();`;

  return (
    <script
      // Boot runs before hydration; inline IIFE may differ from the flight checksum in dev.
      dangerouslySetInnerHTML={{ __html: script }}
      suppressHydrationWarning
    />
  );
}
