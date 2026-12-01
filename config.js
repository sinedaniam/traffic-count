// Paste the Web app URL from Apps Script between the quotes (see SETUP GUIDE). Left empty, the app
// runs in practice mode: it counts and exports on this phone but sends nothing.
self.TC_API = 'https://script.google.com/macros/s/AKfycbxamCFnZwqOJhuwxSuibOlkdiZmQS2CpaGp5UNPvWwlI2gj6U4slNO04K2RjbDHDh7qVQ/exec';

// Used until the phone has fetched the Stations tab of the Google Sheet.
self.TC_STATIONS = [
  { code: 'AYWEYO', name: 'Ayweyo (Ahero-Kisii)', dirA: 'TO KISII', dirB: 'TO AHERO JUNCTION', county: '', region: '' },
  { code: 'SUNEKA', name: 'Suneka (Kisii-Isebania)', dirA: 'TO KISII', dirB: 'TO ISEBANIA', county: '', region: '' },
  { code: 'MIKAI', name: 'Mikai (Oyugis-Ringa)', dirA: 'TO RINGA', dirB: 'TO OYUGIS', county: '', region: '' },
  { code: 'NAMBA', name: 'Namba (Isebania-Migori)', dirA: 'TO MIGORI', dirB: 'TO ISEBANIA', county: '', region: '' }
];
