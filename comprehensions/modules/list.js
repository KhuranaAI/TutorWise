// The skill modules on tutorwise.ca/comprehensions ("My modules").
// One entry per module. `keys` are the places in the browser where the module
// keeps its work; frame.js copies exactly those to and from the student's account.
// Every module also writes tw-module-progress:<id> = {pct, label} so the lists
// can show how far along a student is without knowing how the module works.
export const SKILL_MODULES = [
  { id: "essay", title: "From Paragraph to Essay", level: "Grade 7 writing",
    blurb: "Eight units that build from one solid paragraph to a full essay.",
    keys: ["tutorwise-paragraph-to-essay-v1"] },
  { id: "mainidea", title: "Main Idea and Summary", level: "Grades 4 to 5 reading",
    blurb: "Three short stories. Put the events in order, find the main idea and write a summary.",
    keys: ["mi-summary-module-v2"] },
  { id: "osslt", title: "OSSLT Prep", level: "Grade 10 literacy test",
    blurb: "Six modules on the Ontario literacy test, ending with a full practice test.",
    keys: ["osslt-prep-v1:me"] },
];
export const moduleById = (id) => SKILL_MODULES.find((m) => m.id === id) || null;
export const progressKey = (id) => `tw-module-progress:${id}`;
export const workId = (uid, id) => `${uid}__${id}`; // moduleWork document id
