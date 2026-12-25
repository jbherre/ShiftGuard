// What someone was writing, until they send it or sign out. A session closes after 30 minutes
// without use and signing in loads the page again: without this, the text would be gone. Only this
// tab has it, and only for the person who wrote it.
import { readForm, type DraftForm } from '@shiftguard/design';

const PREFIX = 'sg-draft ';
const keyOf = (email: string, about: string) => `${PREFIX}${email} ${about}`;

/** Storage can be blocked: the text then lasts as long as the page. */
function quietly<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

export const savedDraft = (email: string, about: string): DraftForm | undefined =>
  quietly(() => readForm(JSON.parse(sessionStorage.getItem(keyOf(email, about)) ?? 'null')));

export const saveDraft = (email: string, about: string, form: DraftForm): void => {
  quietly(() => {
    sessionStorage.setItem(keyOf(email, about), JSON.stringify(form));
  });
};

export const dropDraft = (email: string, about: string): void => {
  quietly(() => {
    sessionStorage.removeItem(keyOf(email, about));
  });
};

const SIGNED_OUT = 'sg-signed-out';

/** On sign-out, in this tab and in the others: each one has its own storage. */
export const dropDrafts = (): void => {
  clear();
  quietly(() => {
    const channel = new BroadcastChannel(SIGNED_OUT);
    channel.postMessage(null);
    channel.close();
  });
};

/** Gives back how to stop listening. */
export function dropWithOthers(): (() => void) | undefined {
  return quietly(() => {
    const channel = new BroadcastChannel(SIGNED_OUT);
    channel.onmessage = clear;
    return () => {
      channel.close();
    };
  });
}

const clear = (): void => {
  quietly(() => {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(PREFIX)) sessionStorage.removeItem(key);
    }
  });
};
