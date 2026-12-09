// Where the answer service lives. On this computer (local testing) it is the local copy.
window.SURVEY_API =
  location.hostname === "localhost" || location.hostname === "127.0.0.1"
    ? "http://localhost:8787"
    : "https://line-survey.line-survey.workers.dev";
