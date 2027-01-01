const clockEl = document.getElementById('clock');
const dateEl = document.getElementById('date');
const epochEl = document.getElementById('epoch');
const countEl = document.getElementById('count');
let count = 0;

function tick() {
  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString('en-US', { hour12: false });
  dateEl.textContent = now.toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'
  });
  epochEl.textContent = 'epoch ' + Math.floor(now.getTime() / 1000);
}
tick();
setInterval(tick, 250);

document.getElementById('tap').addEventListener('click', () => {
  count += 1;
  countEl.textContent = count;
});
document.getElementById('reset').addEventListener('click', () => {
  count = 0;
  countEl.textContent = count;
});

// Neural Band gestures arrive as D-pad keys: arrows move focus, Enter selects.
const buttons = [...document.querySelectorAll('button')];
document.addEventListener('keydown', (e) => {
  const i = buttons.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
    e.preventDefault();
    buttons[(i + 1) % buttons.length].focus();
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
    e.preventDefault();
    buttons[(i - 1 + buttons.length) % buttons.length].focus();
  } else if (e.key === 'Enter' && i >= 0) {
    e.preventDefault();
    buttons[i].click();
  }
});
