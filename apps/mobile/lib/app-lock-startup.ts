import { AppState } from "react-native";
import { initializeAppLock } from "./app-lock";

// Headless launches leave protected storage alone. If the app becomes active
// later, the mounted gate starts the read. Only the gate can start a prompt.
if (AppState.currentState === "active") void initializeAppLock();
