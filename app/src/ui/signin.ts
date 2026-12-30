// The first screen: nothing else of the app is reachable until a Google account is signed in.
import { ANSWER, begin, current, finish, SignInError, type Account, type SignInConfig } from '../lib/auth';
import { platform } from '../lib/platform';
import { t, lang, onLang, setLang, type Lang } from '../lib/i18n';
import { btn, h, icon, segmented } from './kit';
import LOGO from '../../public/icons/logo.svg';

// Google's own mark, unchanged, as its sign-in button rules ask.
const G = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

const markup = (svg: string, cls: string) => { const e = h('span', { class: cls, 'aria-hidden': 'true' }); e.innerHTML = svg; return e; };

/** Resolves when somebody is signed in; shows the sign-in screen until then. */
export async function gate(app: HTMLElement, c: SignInConfig): Promise<Account> {
  const known = await current(c); if (known) return known;
  return new Promise<Account>(resolve => {
    let state: 'idle' | 'away' | 'checking' = 'idle', error = '', done = false;
    const draw = () => {
      if (done) return;
      const start = () => {
        error = '';
        try {
          if (!platform.native && !navigator.onLine) throw new SignInError(t('Google could not be reached to check the sign-in. Check your internet connection and try again.'));
          const url = begin(c, platform.native); if (!platform.native) { location.assign(url); return; }
          if (!platform.signIn(url)) throw new SignInError(t('No browser could be opened. Install or enable a browser and try again.')); state = 'away';
        } catch (e) { state = 'idle'; error = (e as Error).message; }
        draw();
      };
      const google = h('button', { type: 'button', class: 'btn btn-google', on: { click: start } }, markup(G, 'google-mark'), h('span', null, t('Continue with Google')));
      app.replaceChildren(h('main', { class: 'signin' }, h('div', { class: 'signin-box' },
        markup(LOGO, 'signin-logo'), h('h1', null, 'AxialCad'), h('p', { class: 'signin-lead' }, t('Sign in to use AxialCad')),
        error ? h('p', { class: 'signin-error', role: 'alert' }, icon('warn'), h('span', null, error)) : null,
        state === 'checking' ? h('p', { class: 'signin-wait', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, t('Signing in'))) : google,
        state === 'away' ? h('p', { class: 'signin-wait', role: 'status' }, t('Finish signing in in your browser, then come back here.')) : null,
        h('p', { class: 'note' }, t('You need the internet to sign in the first time. After that AxialCad works offline.')),
        h('p', { class: 'note' }, t('Google shares your name and email address with AxialCad. They stay on this device, and your drawings are never uploaded.')),
        segmented<Lang>([{ id: 'en', label: 'English' }, { id: 'ar', label: 'العربية' }, { id: 'ckb', label: 'کوردی' }], lang(), setLang))));
    };
    const stop = onLang(draw);
    const answer = async (text: string, keys?: string) => {
      if (done || state === 'checking') return; state = 'checking'; error = ''; draw();
      try { const a = await finish(c, text, keys); done = true; stop(); app.replaceChildren(); resolve(a); }
      catch (e) { state = 'idle'; error = (e as Error).message; draw(); }
    };
    draw(); platform.onSignIn(answer);
    const back = localStorage.getItem(ANSWER); if (back !== null) { localStorage.removeItem(ANSWER); void answer(back); }
    // signed in from another window of the same app
    addEventListener('storage', async () => { if (done || state === 'checking') return; const a = await current(c); if (a && !done) { done = true; stop(); app.replaceChildren(); resolve(a); } });
  });
}
