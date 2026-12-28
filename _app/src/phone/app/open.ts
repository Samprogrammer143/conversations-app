// Going to a chat, a new one, or home, from anywhere in the phone app.
import { useStore } from "../../renderer/lib/store";
import { seen } from "./live";
import { useNav } from "./nav";

const toChats = () => {
  const { pages } = useNav.getState();
  useNav.setState({ tab: "chats", pages: { ...pages, chats: [] }, drawer: false, menu: null, sheet: null });
};
export function openChat(id: string) {
  toChats();
  seen([id]);
  void useStore.getState().select(id);
}
/** A new chat: Pigeon picks where it belongs, unless it is started in a project. */
export function newChat(projectId: string | null = null, typing = false) {
  toChats();
  useStore.getState().startDraft(projectId);
  if (typing) window.setTimeout(() => window.dispatchEvent(new Event("app:focus-composer")), 320);
}
export const goHome = () => newChat();
