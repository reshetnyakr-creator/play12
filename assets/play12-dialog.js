(function () {
  'use strict';

  window.Play12Dialog = {
    open(dialog) {
      if (dialog.open) return;
      const heading = document.getElementById(dialog.getAttribute('aria-labelledby'));
      heading.tabIndex = -1;
      heading.setAttribute('autofocus', '');
      dialog.dataset.opening = '';
      const clear = event => {
        if (event.type === 'pointermove' && !event.movementX && !event.movementY) return;
        delete dialog.dataset.opening;
        dialog.removeEventListener('pointermove', clear);
        dialog.removeEventListener('close', clear);
      };
      dialog.addEventListener('pointermove', clear);
      dialog.addEventListener('close', clear);
      dialog.showModal();
    }
  };
})();
