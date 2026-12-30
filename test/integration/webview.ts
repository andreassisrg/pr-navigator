import { until } from './window';

interface Answer<T> { id: number; result?: { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } } }
interface Target { type: string; url: string; webSocketDebuggerUrl: string }

/**
 * Runs a script inside the visible webview, where VS Code offers extensions no way in. Returns nothing when the
 * webview goes away before it answers, as a form does right after it is submitted.
 */
export async function inWebview<T>(script: string): Promise<T | undefined> {
  const port = process.env['PR_NAVIGATOR_DEBUG_PORT'];
  const target = await until('the webview', async () => {
    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[];
    return targets.find(({ type, url }) => type === 'iframe' && url.startsWith('vscode-webview://'));
  });
  return evaluate<T>(target, `const document = window.document.querySelector('iframe#active-frame').contentDocument; ${script}`);
}

/** Runs a script in the window itself, where the menus are. */
export async function inWorkbench<T>(script: string): Promise<T | undefined> {
  return evaluate<T>(await workbench(), script);
}

/** Menus ignore keys that a script makes up. */
export async function pressEscape(): Promise<void> {
  const target = await workbench();
  const key = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
  for (const type of ['rawKeyDown', 'keyUp']) await send(target, 'Input.dispatchKeyEvent', { type, ...key });
}

function workbench(): Promise<Target> {
  return until('the window', async () => {
    const targets = (await (await fetch(`http://127.0.0.1:${process.env['PR_NAVIGATOR_DEBUG_PORT']}/json/list`)).json()) as Target[];
    return targets.find(({ type, url }) => type === 'page' && url.includes('workbench'));
  });
}

async function evaluate<T>(target: Target, script: string): Promise<T | undefined> {
  const result = (await send<T>(target, 'Runtime.evaluate', { expression: `(() => { ${script} })()`, returnByValue: true }))?.result;
  if (!result) return undefined;
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
  return result.result.value;
}

async function send<T>(target: Target, method: string, params: object): Promise<Answer<T> | undefined> {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    await new Promise((done, failed) => { socket.onopen = done; socket.onerror = socket.onclose = failed; });
    const answer = new Promise<Answer<T> | undefined>((done) => {
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(String(data)) as Answer<T>;
        if (message.id === 1) done(message);
      };
      socket.onclose = () => done(undefined);
      setTimeout(() => done(undefined), 3000);
    });
    socket.send(JSON.stringify({ id: 1, method, params }));
    return await answer;
  } finally {
    socket.close();
  }
}
