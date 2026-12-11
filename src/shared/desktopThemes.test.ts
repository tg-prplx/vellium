import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./api";
import { takePendingChat } from "./appNavigation";
import { applyDesktopTheme } from "./desktopThemes";
import card from "../assets/themes/femme-soule.json";

vi.mock("./api", () => ({
  api: {
    characterList: vi.fn(), characterImportV2: vi.fn(),
    chatList: vi.fn(), chatCreate: vi.fn(), settingsUpdate: vi.fn()
  }
}));

const character = {
  id: "soule", name: card.data.name, avatarUrl: null, lorebookId: "book", tags: [], sortOrder: 1, createdAt: "",
  description: card.data.description, greeting: card.data.first_mes, characterVersion: card.data.character_version,
  systemPrompt: "", personality: "", scenario: "", mesExample: "", creatorNotes: "", alternateGreetings: [],
  postHistoryInstructions: "", creator: "", creatorNotesMultilingual: {}, cardJson: JSON.stringify(card),
  extensions: { vellium_theme: "femme-soule" }
};

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.mocked(api.characterList).mockResolvedValue([]);
  vi.mocked(api.chatList).mockResolvedValue([]);
  vi.mocked(api.characterImportV2).mockResolvedValue(character);
  vi.mocked(api.chatCreate).mockResolvedValue({ id: "new", title: card.data.name, createdAt: "" });
});

afterEach(() => {
  takePendingChat();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("imports the bundled greeting and lorebook once and opens a chat even during startup", async () => {
  const refresh = vi.fn();
  window.addEventListener("vellium:lorebook-catalog-changed", refresh);
  await Promise.all([applyDesktopTheme("femme-soule"), applyDesktopTheme("femme-soule")]);
  expect(api.characterImportV2).toHaveBeenCalledTimes(1);
  const imported = JSON.parse(vi.mocked(api.characterImportV2).mock.calls[0][0]);
  expect(imported.data.character_version).toBe("1.1-en");
  expect(imported.data).toMatchObject({
    first_mes: card.data.first_mes, character_book: card.data.character_book,
    extensions: { vellium_theme: "femme-soule" }
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(api.chatCreate).toHaveBeenCalledExactlyOnceWith("Femme Soule", "soule");
  expect(api.settingsUpdate).toHaveBeenCalledExactlyOnceWith({ desktopSimpleTheme: "femme-soule" });
  expect(takePendingChat()).toBe("new");
  expect(takePendingChat()).toBeNull();
});

it("requests an in-place upgrade of the previous theme card on apply", async () => {
  vi.mocked(api.characterList).mockResolvedValue([{ ...character, characterVersion: "1.0" }]);
  await applyDesktopTheme("femme-soule");
  expect(api.characterImportV2).toHaveBeenCalledWith(expect.stringContaining("1.1-en"),
    { id: "soule", sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
});

it("keeps edits and reopens the existing solo chat, skipping groups and namesakes", async () => {
  vi.mocked(api.characterList).mockResolvedValue([
    { ...character, id: "other", description: "Different character", extensions: {} },
    { ...character, name: "Renamed" }
  ]);
  vi.mocked(api.chatList).mockResolvedValue([
    { id: "group", title: "", createdAt: "", characterId: "soule", characterIds: ["soule", "other"] },
    { id: "solo", title: "", createdAt: "", characterId: "soule" }
  ]);
  await applyDesktopTheme("femme-soule");
  expect(api.characterImportV2).not.toHaveBeenCalled();
  expect(api.chatCreate).not.toHaveBeenCalled();
  expect(takePendingChat()).toBe("solo");
});

it("recognizes a previously imported copy of the bundled JSON", async () => {
  vi.mocked(api.characterList).mockResolvedValue([{ ...character, id: "manual", extensions: {} }]);
  await applyDesktopTheme("femme-soule");
  expect(api.characterImportV2).not.toHaveBeenCalled();
  expect(api.chatCreate).toHaveBeenCalledExactlyOnceWith(card.data.name, "manual");
});

it("keeps the previous theme on import failure and allows a retry", async () => {
  vi.mocked(api.characterImportV2).mockRejectedValueOnce(Error("offline"));
  await expect(applyDesktopTheme("femme-soule")).rejects.toThrow("offline");
  expect(api.settingsUpdate).not.toHaveBeenCalled();
  expect(api.chatCreate).not.toHaveBeenCalled();
  await applyDesktopTheme("femme-soule");
  expect(takePendingChat()).toBe("new");
});

it("applies Dotted without accessing characters or chats", async () => {
  await applyDesktopTheme("dotted");
  expect(api.settingsUpdate).toHaveBeenCalledExactlyOnceWith({ desktopSimpleTheme: "dotted" });
  expect(api.characterList).not.toHaveBeenCalled();
  expect(api.chatList).not.toHaveBeenCalled();
  expect(takePendingChat()).toBeNull();
});
