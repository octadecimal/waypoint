import { hookstate, useHookstate } from "@hookstate/core";
import { type ReactNode, useEffect } from "react";

import { sessionSchema } from "../../shared/sign-in.ts";
import { ask, ConnectionProblem, isSignedIn, onSignInChange, signIn, signOut, takeTicket } from "../connection/index.ts";

type State = "checking" | "signed-in" | "link-refused" | "sign-in-needed" | "signed-out" | "different-server" | "unreachable";

const state = hookstate<State>("checking");
const button = "min-h-11 rounded-lg bg-emerald-800 px-4 font-medium text-white focus-visible:outline-2";

/** Signs in with the ticket in the address, or with what this browser saved. Call it once, before the page draws. */
export async function startSignIn(): Promise<void> {
  const ticket = takeTicket();
  if (ticket !== null) {
    try {
      await signIn(ticket);
    } catch (error) {
      // An earlier sign-in of this browser may still work.
      if (!isSignedIn()) {
        state.set(error instanceof ConnectionProblem && error.reason === "unreachable" ? "unreachable" : "link-refused");
        return;
      }
    }
  }
  await checkSignIn();
}

async function checkSignIn(): Promise<void> {
  try {
    await ask("GET", "/api/session", sessionSchema);
    state.set("signed-in");
  } catch (error) {
    reportProblem(error);
  }
}

/** Shows what is wrong with the connection in place of the app. False means that the screen has to handle it. */
export function reportProblem(error: unknown): boolean {
  const reason = error instanceof ConnectionProblem ? error.reason : "unreachable";
  if (reason === "refused") return false;
  state.set(reason);
  return true;
}

export async function endSignIn(): Promise<void> {
  await signOut();
  state.set("signed-out");
}

const OPEN_AGAIN = <>On this PC, run <code>upshot dashboard next</code> to open it.</>;
const TEXTS: Readonly<Record<Exclude<State, "checking" | "signed-in">, { title: string; text: ReactNode; again: boolean }>> = {
  "link-refused": { title: "This link no longer works", text: <>A sign-in link works once, for 30 seconds. {OPEN_AGAIN}</>, again: false },
  "sign-in-needed": { title: "Open the dashboard again", text: <>A sign-in ends when the dashboard&apos;s server stops. {OPEN_AGAIN}</>, again: false },
  "signed-out": { title: "You are signed out", text: OPEN_AGAIN, again: false },
  "different-server": {
    title: "This is a different server",
    text: <>Another program answers at this address, so the page sent it nothing. {OPEN_AGAIN}</>,
    again: true,
  },
  unreachable: { title: "The dashboard is not answering", text: <>Its server may have stopped. {OPEN_AGAIN}</>, again: true },
};

/** Shows the app to a signed-in browser, and otherwise says what to do. */
export function SignInGate({ children }: { children: ReactNode }) {
  const current = useHookstate(state).get();
  useEffect(() => onSignInChange(() => { void checkSignIn(); }), []);
  if (current === "signed-in") return children;
  if (current === "checking") return <p className="p-6" role="status">Opening the dashboard</p>;
  const { title, text, again } = TEXTS[current];
  return (
    <main className="mx-auto max-w-xl p-6 text-slate-900">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="my-4">{text}</p>
      {again ? <button className={button} type="button" onClick={() => { void checkSignIn(); }}>Check again</button> : null}
    </main>
  );
}
