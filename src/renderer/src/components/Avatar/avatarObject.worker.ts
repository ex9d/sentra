import { parseObj } from "./objParser";
self.onmessage = (
  event: MessageEvent<{
    id: number;
    text: string;
  }>,
) => {
  try {
    self.postMessage({ id: event.data.id, result: parseObj(event.data.text) });
  } catch (error) {
    self.postMessage({
      id: event.data.id,
      error: error instanceof Error ? error.message : "Model parsing failed",
    });
  }
};
