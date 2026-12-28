// The phone's own pieces of the window, in their places. Before Detail loads (it reads them as it does).
import { slots } from "../../renderer/lib/slots";
import { session } from "../state";
import { RunBar } from "./Autos";
import { openWords } from "./Call";
import { ConnectSheet } from "./Connections";
import { ChatHeader, OtherPc } from "./Chat";
import { HomeBody, HomeHeader } from "./Home";

slots.chatHeader = ChatHeader;
slots.draftHeader = HomeHeader;
slots.draftBody = HomeBody;
slots.chatBar = RunBar;
slots.callWords = openWords;
slots.otherPc = OtherPc;
slots.connectApp = ConnectSheet;
slots.here = () => {
  const s = session()?.state;
  return s?.pcs.find((p) => p.device === s.current)?.name ?? "your PC";
};
