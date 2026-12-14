import AppServer from "./server/AppServer";

// docker stop sends SIGTERM and waits 10 s before SIGKILL
const STOP_DEADLINE_MS = 8000;

const appServer = new AppServer();

appServer
  .start()
  .then(() => {
    console.log("NanitService started");
  })
  .catch((err) => {
    console.error("NanitService start failed!", { err });
    process.exit(1);
  });

let stopping = false;
function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log("NanitService stopping", { signal });
  setTimeout(() => {
    console.error("NanitService stop timed out");
    process.exit(1);
  }, STOP_DEADLINE_MS).unref();
  appServer
    .stop()
    .then(() => {
      console.log("NanitService stopped");
      process.exit(0);
    })
    .catch((err) => {
      console.error("NanitService stop failed!", { err });
      process.exit(1);
    });
}

process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
