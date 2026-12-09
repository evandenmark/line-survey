// The surveys this service knows. Each is one JSON file in /surveys.
import test1 from "../../surveys/test1.json";
import test2 from "../../surveys/test2.json";

export const SURVEYS = Object.fromEntries([test1, test2].map((s) => [s.id, s]));
