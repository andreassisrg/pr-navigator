import { downloadAndUnzipVSCode } from '@vscode/test-electron';

/** Gets VS Code, trying again when the network fails for a moment. */
export async function download(): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await downloadAndUnzipVSCode(process.env['VSCODE_TEST_VERSION'] ?? 'stable');
    } catch (error) {
      if (attempt === 3) throw error;
      console.error(error);
      await new Promise((done) => setTimeout(done, 10_000));
    }
  }
}
