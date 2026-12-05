export { resolveApiAssetUrl, type StreamCallbacks } from "./api/core";
import { accountSettingsClient } from "./api/accountSettingsClient";
import { agentClient } from "./api/agentClient";
import { characterEngineClient } from "./api/characterEngineClient";
import { chatClient } from "./api/chatClient";
import { contentClient } from "./api/contentClient";
import { dataClient } from "./api/dataClient";
import { extensionClient } from "./api/extensionClient";
import { liveClient } from "./api/liveClient";
import { pluginClient } from "./api/pluginClient";
import { providerClient } from "./api/providerClient";
import { novelClient } from "./api/novelClient";
import { writerClient } from "./api/writerClient";

export const api = {
  ...accountSettingsClient,
  ...agentClient,
  ...providerClient,
  ...extensionClient,
  ...liveClient,
  ...pluginClient,
  ...chatClient,
  ...characterEngineClient,
  ...contentClient,
  ...dataClient,
  ...novelClient,
  ...writerClient
};
