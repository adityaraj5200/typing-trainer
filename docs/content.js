export const passages = [
  "The train crossed the river just before sunrise. Through the window, I could see the first lights coming on in the houses below.",
  "When the rain stopped, we took the long way home. The streets smelled of wet earth, and the little shops were still open.",
  "I set the kettle down and opened the notebook. There were three things left to do, and the hardest one was deciding where to start.",
  "For a while, the only sound in the room was the clock. Then Maya looked up from her book and asked, 'Did you hear that?'",
  "The path narrowed as it climbed the hill. At the top, we could finally see the water between the trees.",
  "A small blue bicycle leaned against the bakery wall. Someone had left a paper bag in its basket, still warm from the oven.",
  "By the time the lights came on, the crowd had already gone home. We stayed to gather the chairs and close the windows.",
  "Every morning, the gardener checked the soil before turning on the hose. The plants near the gate always needed a little more water.",
  "I thought the box was empty until something slid across the bottom. Inside was a photograph of a place I had never seen.",
  "She wrote the address on the back of the envelope. The ink took a moment to dry, so she held it by the corner."
];

export function randomPassage(previous) {
  const choices = passages.filter(passage => passage !== previous);
  return choices[Math.floor(Math.random() * choices.length)];
}

const words = [...new Set((passages.join(" ") + " " +
  "their those these through thought therefore bother another together rather gather weather leather neither whether " +
  "before behind beside below because friend field piece chief brief believe receive ceiling achieve " +
  "about above around again against answer almost always allow along across after afternoon " +
  "street stream strong strange straight strength station start still stop stand stayed " +
  "quick quiet quite question queen kind keep known knowledge light night bright right sight high " +
  "great green grow ground group train trail tree treat track corner coffee office " +
  "apple happen happy letter better little bottle settle correct collect connect close clothes " +
  "first last next left list life line live leave learn early year near clear " +
  "today tomorrow time team turn true trust carry carefully ready steady easy busy " +
  "change chance check watch catch choose teach each much such which while white " +
  "write written writing word world work wrong window winter wind walk water wait " +
  "book look took cook good food wood room moon soon open often over under " +
  "same some come home done stone one once only every even ever never however " +
  "small smell smile mile move more most must might meet meant many make " +
  "plan plain place plane play please point paint plant part party paper page " +
  "show should share shape shade ship shore short shoot shop sharp shirt " +
  "think thank thin thick thing third north south month mouth smooth").toLowerCase().match(/[a-z]+/g))];

export function record(stats, passage, position, correct) {
  const ending = passage.slice(Math.max(0, position - 2), position + 1);
  for (let size = 1; size <= ending.length; size++) {
    const pattern = ending.slice(-size);
    const counts = stats[pattern] ??= [0, 0];
    counts[0]++;
    if (!correct) counts[1]++;
  }
}

export function weaknesses(stats) {
  return Object.entries(stats).filter(([, [attempts, misses]]) => attempts >= 3 && misses >= 2)
    .sort((a, b) => score(b[1]) - score(a[1]) || b[0].length - a[0].length);
}

function score([attempts, misses]) {
  return misses / (attempts + 8);
}

export function makeDrill(pattern, passage, position) {
  const token = passage.slice(0, position + 1).split(" ").at(-1);
  const rest = passage.slice(position + 1).split(" ")[0];
  const example = token + rest;
  const match = words.filter(word => word.includes(pattern));
  const fromPassages = passages.flatMap(text => {
    const tokens = text.split(" ");
    if (!pattern.includes(" ")) return tokens;
    return tokens.slice(0, -1).map((word, index) => word + " " + tokens[index + 1]);
  }).filter(text => text.includes(pattern));
  const choices = [...new Set([...match, ...fromPassages, ...(example.includes(pattern) ? [example] : [])])];
  if (!choices.length) return pattern.trim() ? Array(16).fill(pattern.trim()).join(" ") : "the first light in the morning";
  const pool = [...choices];
  const result = [];
  for (let i = 0; i < 16; i++) {
    if (!pool.length) pool.push(...choices);
    result.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  return result.join(" ");
}
