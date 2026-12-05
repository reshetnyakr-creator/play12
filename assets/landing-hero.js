// The alternate copy shares the grid track so both pages size the CTA row from
// the same text, including when a loaded font or a resize changes line wrapping.
(async () => {
  const hero = document.getElementById('hero');
  const copy = hero?.querySelector('.hero-copy');
  const button = hero?.querySelector('.button-primary');
  const visual = hero?.querySelector('.hero-visual');
  const image = visual?.querySelector('img');
  if (!copy || !button || !image) return;
  const keyboardAxis = Number(getComputedStyle(hero).getPropertyValue('--keyboard-axis'));
  const alignIllustration = () => {
    const {height} = image.getBoundingClientRect();
    const buttonBox = button.getBoundingClientRect();
    const top = buttonBox.top + buttonBox.height / 2 - keyboardAxis * height - hero.getBoundingClientRect().top;
    hero.style.setProperty('--hero-art-top', `${top}px`);
    visual.toggleAttribute('data-aligned', height > 0 && top >= 0);
  };
  const observer = new ResizeObserver(alignIllustration);
  for (const element of [hero, copy, button, image]) observer.observe(element);
  alignIllustration();
  const language = document.documentElement.lang === 'ru' ? 'en' : 'ru';
  try {
    const response = await fetch(language === 'ru' ? '/ru/?hero-layout=1' : '/?hero-layout=1');
    if (!response.ok) return;
    const alternate = new DOMParser().parseFromString(await response.text(), 'text/html')
      .querySelector('#hero .hero-copy');
    if (!alternate) return;
    alternate.lang = language;
    alternate.setAttribute('aria-hidden', 'true');
    alternate.inert = true;
    copy.after(alternate);
    observer.observe(alternate);
    alignIllustration();
  } catch {
    // The local copy stays readable if the sibling page is unavailable.
  }
})();
