(function (root) {
  'use strict';
  const questions = [
    { id: 'cilj', title: 'Koji je tvoj glavni cilj?', options: ['Izgubim masti, postanem lean', 'Izgradim mišiće, nabacim masu', 'Postanem zdraviji i razvijem um, konstantnost', 'Da izgledam i osećam se bolje, samopouzdanje'] },
    { id: 'pokusaji', title: 'Šta si pokušavao pre ovoga?', options: ['Probao sam sam', 'Probao sam sa personalnim trenerom', 'Nisam do sad pokušavao'] },
    { id: 'iskustvo', title: 'Koji si level treninga?', options: ['Početnik: manje od 1 godine', 'Srednji: 1–3 godine', 'Napredni: više od 3 godine'] },
    { id: 'prepreka', title: 'Šta misliš da te je do sad najviše sprečavalo da dođeš do cilja?', options: ['Manjak konstantnosti', 'To što nemam jasan plan šta radim', 'Ishrana mi je loša', 'Slab karakter'] },
    { id: 'motivacija', title: 'Šta te je motivisalo da baš sad počneš?', options: ['Dosta mi je sopstvenih neuspelih pokušaja', 'Dostigao sam plato', 'Imam važan event uskoro', 'Konačno sam spreman da uložim u sebe'] },
    { id: 'ozbiljnost', title: 'Koliko si ozbiljan u tome da ostvariš svoje ciljeve?', options: ['10/10 — krećemo odmah', 'Veoma ozbiljan, spreman da započnem', 'Zanima me, razmišljam o opcijama'] }
  ];
  function normalizePhone(value) {
    if (typeof value !== 'string' || value.length > 40 || !/^[+\d\s().-]+$/.test(value)) return null;
    let phone = value.replace(/[\s().-]/g, '');
    if (phone.startsWith('00')) phone = '+' + phone.slice(2);
    return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
  }
  const api = { questions, normalizePhone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.UpitnikData = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
