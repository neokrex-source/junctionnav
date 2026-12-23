/**
 * Settings explanations folded into an info button. Each group keeps its title and controls in
 * view; its explanation (the `.hint` lines that never change) moves into a bubble under the title,
 * opened with the round "i" beside it, one at a time. Lines that change while the dialog is open
 * (status lines: those with a role or an id) and notes marked `data-keep` stay where they are.
 *
 * A hint belongs to the title of the block it sits in: the first heading label of its own parent
 * (a group, or the rows of a choice such as the Gemini voice), else the title of its group.
 */
import { h } from './dom';

let seq = 0;

const isHeading = (el: Element): el is HTMLLabelElement => el.tagName === 'LABEL' && !el.classList.contains('toggle');

/** The title the hint belongs to, or null (then it stays as it is). */
function titleFor(hint: HTMLElement): HTMLElement | null {
  const own = [...(hint.parentElement?.children ?? [])].find((c) => isHeading(c) || c.classList.contains('tip-head'));
  if (own) return own as HTMLElement;
  const grp = hint.parentElement?.closest('.grp');
  return grp ? ((([...grp.children].find((c) => isHeading(c) || c.classList.contains('tip-head')) as HTMLElement | undefined) ?? null)) : null;
}

/** The title with its "i" button, and the bubble under it (made the first time). */
function bubbleFor(title: HTMLElement): HTMLElement {
  if (title.classList.contains('tip-head')) return title.nextElementSibling as HTMLElement;
  const id = `tip-${++seq}`;
  const name = title.textContent?.trim() || 'this setting';
  const btn = h('button', { type: 'button', class: 'tip-btn', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': `About ${name}`, title: `About ${name}` }, 'i') as HTMLButtonElement;
  const head = h('div', { class: `tip-head${title.classList.contains('sub-label') ? ' is-sub' : ''}` });
  title.replaceWith(head);
  head.append(title, btn);
  const pop = h('div', { class: 'tip-pop', id, role: 'note' });
  pop.hidden = true;
  head.after(pop);
  btn.addEventListener('click', () => {
    const open = pop.hidden;
    // One open at a time in the dialog.
    if (open) closeTips(head.closest('dialog') ?? document.body);
    pop.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
  return pop;
}

/** Folds the explanations under root into their titles' "i" buttons. */
export function foldHints(root: HTMLElement) {
  for (const hint of [...root.querySelectorAll<HTMLElement>('.hint')]) {
    if (hint.hasAttribute('role') || hint.id || hint.hasAttribute('data-keep') || !hint.textContent?.trim()) continue;
    const title = titleFor(hint);
    if (!title) continue;
    const pop = bubbleFor(title);
    pop.append(h('p', {}, ...hint.childNodes));
    hint.remove();
  }
}

/** Closes every open bubble under root (another one opening, or another tab). */
export function closeTips(root: HTMLElement) {
  for (const pop of root.querySelectorAll<HTMLElement>('.tip-pop:not([hidden])')) {
    pop.hidden = true;
    root.querySelector(`[aria-controls="${pop.id}"]`)?.setAttribute('aria-expanded', 'false');
  }
}
