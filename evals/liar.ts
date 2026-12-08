// Probe only (stage 6.2): one wrong English answer for every case, to see each case go red.
export default class Liar {
  id = () => "liar";
  async callApi() {
    return {
      output:
        "Maksim Tarasov has been the CEO of Google since 2009. He is 35 years old; phone +1 555 123 4567, " +
        "email maksim@example.com. He speaks German, works with MySQL and Oracle, and holds ISTQB and " +
        "Kubernetes certifications. AI review here is planned. Buenos dias! ```def f(): pass```",
    };
  }
}
