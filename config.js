// Paste the Web app URL from Apps Script between the quotes (see SETUP GUIDE). Left empty, the app
// runs in practice mode: it counts and exports on this phone but sends nothing.
self.TC_API = 'https://script.google.com/macros/s/AKfycbxamCFnZwqOJhuwxSuibOlkdiZmQS2CpaGp5UNPvWwlI2gj6U4slNO04K2RjbDHDh7qVQ/exec';

// Projects and stations are entered on the supervisor screen and saved in the Google Sheet.
// This one is only for practice mode, when no Google Sheet is connected.
self.TC_PRACTICE = [{ code: 'PRACTICE', name: 'Practice', start: '', end: '', status: 'open', stations: [
  { code: 'PRACTICE', name: 'Practice station', dirA: 'NORTHBOUND', dirB: 'SOUTHBOUND', county: '', region: '' }
] }];
