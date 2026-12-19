import { hookstate, useHookstate } from "@hookstate/core";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router";

import { sessionSchema } from "../../shared/sign-in.ts";
import { ask } from "../connection/index.ts";
import { endSignIn, reportProblem } from "../sign-in/index.tsx";

const taps = hookstate(0);
const button = "min-h-11 rounded-lg bg-emerald-800 px-4 font-medium text-white focus-visible:outline-2";
const link = "inline-flex min-h-11 items-center underline aria-[current=page]:font-semibold";

/** A stand-in page that uses each client library, so that the sizes and the packaging are real. */
export function ProofLayout() {
  return (
    <div className="mx-auto max-w-xl p-6 text-slate-900">
      <h1 className="text-2xl font-semibold">Upshot 4.0 preview</h1>
      <nav aria-label="Pages" className="my-4 flex gap-4">
        <NavLink className={link} to="/" end>
          First page
        </NavLink>
        <NavLink className={link} to="/second">
          Second page
        </NavLink>
        <button className={link} type="button" onClick={() => { void endSignIn(); }}>
          Sign out
        </button>
      </nav>
      <main>
        <Outlet />
      </main>
    </div>
  );
}

export function ProofPage() {
  return (
    <>
      <p className="mb-4">This page shows that the built files run. The dashboard itself is not here yet.</p>
      <Dialog.Root>
        <Dialog.Trigger className={button}>Show the build</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-slate-950/60" />
          <Dialog.Content className="fixed inset-x-4 top-1/4 mx-auto max-w-sm rounded-xl bg-white p-6 text-slate-900">
            <Dialog.Title className="text-lg font-semibold">Build</Dialog.Title>
            <Dialog.Description asChild>
              <BuildLine />
            </Dialog.Description>
            <Dialog.Close className={button}>Close</Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

export function SecondPage() {
  const count = useHookstate(taps);
  return (
    <button className={button} type="button" onClick={() => { count.set((value) => value + 1); }}>
      Pressed {count.get()} times
    </button>
  );
}

function BuildLine(props: React.HTMLAttributes<HTMLParagraphElement>) {
  const [text, setText] = useState("Reading the build");
  useEffect(() => {
    let shown = true;
    ask("GET", "/api/session", sessionSchema)
      .then(({ version, build }) => { if (shown) setText(`${version}, build ${build}`); })
      .catch((error: unknown) => {
        if (shown && !reportProblem(error)) setText("The build could not be read. Close this and try again.");
      });
    return () => { shown = false; };
  }, []);
  return <p {...props} className="my-4">{text}</p>;
}
