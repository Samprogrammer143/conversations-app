import type { Confirm } from "../components/ConfirmSheet";

export const bypassConfirm = (place: string, onServer: boolean, forNewChats = false): Confirm => ({
  title: forNewChats ? "Stop asking in new chats?" : "Stop asking in this chat?",
  why: "Not recommended. Commands, file changes and connected tools run without asking you, including ones that delete files or can't be undone. A web page or file the model reads could trick it into running something.",
  box: (forNewChats
    ? "This applies to new chats you start in this workspace on this computer and the agents they start. Existing chats and Percy’s chats keep their modes. Changing the default back won’t switch off bypass in chats already started."
    : "Only this chat, and the agents it starts, until you pick another mode.")
    + (onServer ? " On your server it goes on without asking while Pigeon is closed or can't reach it, also if you switch back meanwhile." : "")
    + " The built-in browser still asks before paying, buying or deleting.",
  agree: `I understand the model can change or delete anything on ${place} without asking me, and that this is my responsibility.`,
  confirm: "Bypass permissions",
  keep: "Keep asking",
  danger: true,
  confirmDefaultBypass: forNewChats,
});
