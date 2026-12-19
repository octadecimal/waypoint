import "./setup.ts";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";

import { ProofLayout, ProofPage, SecondPage } from "./proof/index.tsx";
import { SignInGate, startSignIn } from "./sign-in/index.tsx";
import "./styles.css";

// First of all, because this takes the ticket out of the address before the router reads it.
void startSignIn();

const router = createBrowserRouter([
  {
    path: "/",
    Component: ProofLayout,
    children: [
      { index: true, Component: ProofPage },
      { path: "second", Component: SecondPage },
    ],
  },
]);

const root = document.getElementById("root");
if (root === null) throw new Error("The page has no root element.");
createRoot(root).render(
  <StrictMode>
    <SignInGate>
      <RouterProvider router={router} />
    </SignInGate>
  </StrictMode>,
);
