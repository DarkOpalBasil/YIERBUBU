import './petMenu.css';
import { tauri, type Character, type PetPreferences } from './desktopApi';

const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const pause = document.querySelector<HTMLButtonElement>('#pause')!;
const characterButtons = [...document.querySelectorAll<HTMLButtonElement>('#character-switch [data-character]')];

function displayCharacter(character: Character): void {
  for (const button of characterButtons) {
    button.classList.toggle('checked', button.dataset.character === character);
    button.setAttribute('aria-pressed', String(button.dataset.character === character));
  }
}

function applyCharacter(character: Character) {
  document.documentElement.dataset.character = character;
}

async function refresh() {
  if (!tauri) return;
  const [paused, character] = await Promise.all([
    tauri.core.invoke<boolean>('pet_menu_paused'),
    tauri.core.invoke<Character>('pet_menu_character'),
  ]);
  applyCharacter(character);
  pause.textContent = paused ? '恢复键鼠响应' : '暂停键鼠响应';
  pause.dataset.action = paused ? 'resume' : 'pause';
  displayCharacter(character);
}

function opened() {
  items[0].focus({ preventScroll: true });
  void refresh().catch(console.error);
}

function dismiss(action?: string) {
  void tauri?.core.invoke('close_pet_menu', { action: action ?? null }).catch(console.error);
}

for (const item of items) {
  item.addEventListener('click', () => dismiss(item.dataset.action));
}

for (const button of characterButtons) {
  button.addEventListener('click', async () => {
    const character = button.dataset.character as Character;
    displayCharacter(character);
    await tauri?.core.invoke('set_pet_preference', { change: { kind: 'character', value: character } })
      .catch(console.error);
  });
}

document.addEventListener('keydown', event => {
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  let next: number;
  switch (event.key) {
    case 'Escape':
    case 'Tab':
      event.preventDefault();
      dismiss();
      return;
    case 'Home': next = 0; break;
    case 'End': next = items.length - 1; break;
    case 'ArrowDown': next = (current + 1) % items.length; break;
    case 'ArrowUp': next = (current - 1 + items.length) % items.length; break;
    default: return;
  }
  event.preventDefault();
  items[next].focus();
});
document.addEventListener('contextmenu', event => event.preventDefault());
void tauri?.window.getCurrentWindow().listen<PetPreferences>('pet-preferences', ({ payload }) => {
  applyCharacter(payload.character);
}).catch(console.error);
window.addEventListener('focus', opened);
if (document.hasFocus()) opened();
else void refresh().catch(console.error);
