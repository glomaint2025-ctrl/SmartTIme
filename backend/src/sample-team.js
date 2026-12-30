'use strict';
// The sample accounts (fixed test passwords), used by backend/seed-demo.js and backend/add-sample-team.js:
//   1 admin
//   Agent 1 (Kamal) with 10 Team Leaders, each with 5 Sales Partners
//   Agent 2 (Nimali) with 2 Team Leaders
const ADMIN = { name: 'Store Admin', email: 'admin@technest.lk', password: 'Admin@123' };
const AGENT1 = { name: 'Kamal Perera', email: 'agent1@technest.lk', password: 'Agent1@123', phone: '0771000001', city: 'Colombo' };
const AGENT2 = { name: 'Nimali Fernando', email: 'agent2@technest.lk', password: 'Agent2@123', phone: '0772000002', city: 'Kandy' };
// Agent 1's team: [Team Leader, city, [their 5 Sales Partners]]
const SUB_NAMES = [
  ['Hiragi Silva', 'Galle', ['Kasun Jayasinghe', 'Dilini Wickrama', 'Ruwan Bandara', 'Sachin Herath', 'Imesha Perera']],
  ['Sajith Kumara', 'Matara', ['Tharindu Herath', 'Nadeesha Rathnayake', 'Chamara Dias', 'Oshadi Fernando', 'Pasan Wijeratne']],
  ['Ishara Gunawardena', 'Kurunegala', ['Pradeep Senanayake', 'Malsha Jayawardena', 'Lahiru Abeysekara', 'Thilini Dissanayake', 'Ramesh Silva']],
  ['Dinesh Rajapaksha', 'Negombo', ['Sanduni Peiris', 'Asela Weerasinghe', 'Gayani Samarasinghe', 'Kalana Mendis', 'Hiruni Gamage']],
  ['Shehani de Mel', 'Jaffna', ['Kavindu Ranasinghe', 'Hasini Liyanage', 'Nuwan Karunaratne', 'Dulanjali Wijesekara', 'Isuru Pathirana']],
  ['Chathura Wijesinghe', 'Kandy', ['Amaya Kodikara', 'Buddhika Ratnayake', 'Sewwandi Jayakody', 'Janith Alwis', 'Nethmi Kulathunga']],
  ['Madhavi Ekanayake', 'Anuradhapura', ['Lakshan Premadasa', 'Rashmi Hettiarachchi', 'Supun Wanigasekara', 'Kaushalya Edirisinghe', 'Dilan Senarath']],
  ['Ravindu Gamage', 'Ratnapura', ['Piumi Jayasekara', 'Gihan Amarasinghe', 'Shanika Rodrigo', 'Yasiru Nanayakkara', 'Chanuli Basnayake']],
  ['Tharushi Fonseka', 'Badulla', ['Heshan Munasinghe', 'Ayesha Wickramasinghe', 'Nalin Weerakkody', 'Sithumi Ranaweera', 'Chamod Kumarasinghe']],
  ['Ruchira Bandara', 'Trincomalee', ['Udari Gunasekara', 'Kasun Lakmal', 'Ishani Dharmasena', 'Nipun Jayaweera', 'Tharaka Liyanage']],
];
// Agent 2's team.
const AGENT2_SUBS = [['Upul Jayalath', 'Kandy'], ['Sachini Weerakoon', 'Kandy']];

// Every agent account in order (leaders before their team), with who they report to.
function sampleAgents() {
  const out = [{ ...AGENT1, parent: null, level: 1, label: 'Agent 1 (Business Development Manager)' }];
  SUB_NAMES.forEach(([name, city, kids], i) => {
    const n = i + 1;
    out.push({ name, city, email: `sub${n}@technest.lk`, password: `Sub${n}@123`, phone: `0771000${String(10 + n).padStart(3, '0')}`,
      parent: AGENT1.email, level: 2, label: `  Team Leader ${n} of Agent 1` });
    kids.forEach((kid, j) => {
      const m = j + 1;
      out.push({ name: kid, city, email: `sub${n}-${m}@technest.lk`, password: `Sub${n}-${m}@123`, phone: `07710${String(n).padStart(2, '0')}${m}0`,
        parent: `sub${n}@technest.lk`, level: 3, label: `    Sales Partner ${n}.${m} (under ${name})` });
    });
  });
  out.push({ ...AGENT2, parent: null, level: 1, label: 'Agent 2 (Business Development Manager)' });
  AGENT2_SUBS.forEach(([name, city], i) => {
    const n = i + 1;
    out.push({ name, city, email: `agent2-sub${n}@technest.lk`, password: `A2Sub${n}@123`, phone: `077200001${n}`,
      parent: AGENT2.email, level: 2, label: `  Team Leader ${n} of Agent 2` });
  });
  return out;
}

// LOGINS.txt text for the admin + agents (codes come from the database).
function loginsText(rows, extra = []) {
  const w = Math.max(...rows.map((l) => l.label.length)) + 2;
  const ew = Math.max(...rows.map((l) => l.email.length)) + 2;
  return [
    'TechNest - sample logins',
    '========================',
    '',
    'Sign in: https://technest-indol.vercel.app/login   (or http://localhost:3000/login on this PC)',
    'These passwords are fixed for testing. Change them before real customers use the site.',
    'Only the admin creates new accounts: Admin -> Agents -> Add agent.',
    '',
    `${'Who'.padEnd(w)}${'Email'.padEnd(ew)}${'Password'.padEnd(18)}Agent code / name`,
    `${'-'.repeat(w)}${'-'.repeat(ew)}${'-'.repeat(18)}-----------------`,
    ...rows.map((l) => `${l.label.padEnd(w)}${l.email.padEnd(ew)}${l.password.padEnd(18)}${l.code ? `${l.code}  ` : ''}${l.name}`),
    '',
    ...extra,
  ].join('\r\n');
}

module.exports = { ADMIN, AGENT1, AGENT2, SUB_NAMES, AGENT2_SUBS, sampleAgents, loginsText };
