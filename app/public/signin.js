// Google returns here. The answer goes to the Android app (state "a.…") or to the web app on this address (state "w.…").
// Nothing is checked here: the app that began the sign-in verifies Google's signature itself.
(() => {
  const TEXT = {
    en: ['Google has answered. Return to the app to finish signing in.', 'Open AxialCad', 'There is no sign-in in progress here. Open AxialCad and start again.'],
    ar: ['وصل رد Google. عُد إلى التطبيق لإكمال تسجيل الدخول.', 'فتح AxialCad', 'لا يوجد تسجيل دخول جارٍ هنا. افتح AxialCad وابدأ من جديد.'],
    ckb: ['وەڵامی Google گەیشت. بۆ تەواوکردنی چوونەژوورەوە بگەڕێوە بۆ بەرنامەکە.', 'کردنەوەی AxialCad', 'لێرە هیچ چوونەژوورەوەیەک لە ئارادا نییە. AxialCad بکەرەوە و دووبارە دەست پێ بکە.'],
  };
  const answer = location.hash.slice(1) || location.search.slice(1);
  history.replaceState(null, '', location.pathname); // keep the token out of the address bar and history
  const [kind, lang] = (new URLSearchParams(answer).get('state') || '').split('.');
  const say = TEXT[lang] || TEXT.en, text = document.getElementById('text'), open = document.getElementById('open');
  document.documentElement.lang = TEXT[lang] ? lang : 'en';
  document.documentElement.dir = lang === 'ar' || lang === 'ckb' ? 'rtl' : 'ltr';
  if (kind === 'w') { localStorage.setItem('axial.signin', answer); location.replace('./'); return; }
  if (kind !== 'a') { text.textContent = say[2]; return; }
  // The package name makes sure that no other app can receive the answer.
  const link = 'intent://signin?r=' + encodeURIComponent(answer) + '#Intent;scheme=axialcad;package=com.axialume.axialcad;end';
  text.textContent = say[0]; open.textContent = say[1]; open.href = link; open.hidden = false;
  location.href = link; // some browsers wait for a tap on the button instead
})();
