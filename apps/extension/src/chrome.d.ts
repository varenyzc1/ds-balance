/** The few extension APIs this extension uses (Chrome MV3; Edge and other Chromium browsers alike). */
declare namespace chrome {
  namespace runtime {
    function sendMessage<T = unknown>(message: unknown): Promise<T>;
    function openOptionsPage(): Promise<void>;
    function getURL(path: string): string;
    function reload(): void;
    const id: string;
    function getManifest(): { name: string; version: string };
    const onMessage: {
      addListener(
        callback: (
          message: unknown,
          sender: { tab?: { id?: number } },
          sendResponse: (response: unknown) => void,
        ) => boolean | void,
      ): void;
    };
  }
  namespace storage {
    namespace local {
      function get(keys: string[]): Promise<Record<string, unknown>>;
      function set(items: Record<string, unknown>): Promise<void>;
      function remove(keys: string[]): Promise<void>;
    }
    const onChanged: {
      addListener(callback: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
    };
  }
  namespace tabs {
    function reload(tabId: number): Promise<void>;
    function create(properties: { url: string }): Promise<unknown>;
  }
  namespace action {
    const onClicked: { addListener(callback: () => void): void };
  }
}
