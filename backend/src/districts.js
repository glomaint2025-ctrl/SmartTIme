'use strict';
// Sri Lanka's 25 districts (the browser has the same list in frontend/js/common.js as TN.DISTRICTS).
const DISTRICTS = ['Ampara', 'Anuradhapura', 'Badulla', 'Batticaloa', 'Colombo', 'Galle', 'Gampaha', 'Hambantota', 'Jaffna',
  'Kalutara', 'Kandy', 'Kegalle', 'Kilinochchi', 'Kurunegala', 'Mannar', 'Matale', 'Matara', 'Monaragala', 'Mullaitivu',
  'Nuwara Eliya', 'Polonnaruwa', 'Puttalam', 'Ratnapura', 'Trincomalee', 'Vavuniya'];

// Common towns that are not a district name themselves -> their district (used to fill in older accounts).
const TOWN_DISTRICT = {
  negombo: 'Gampaha', 'mount lavinia': 'Colombo', dehiwala: 'Colombo', moratuwa: 'Colombo', maharagama: 'Colombo', kottawa: 'Colombo',
  nugegoda: 'Colombo', 'sri jayawardenepura kotte': 'Colombo', kotte: 'Colombo', homagama: 'Colombo', kaduwela: 'Colombo',
  'ja-ela': 'Gampaha', wattala: 'Gampaha', kadawatha: 'Gampaha', minuwangoda: 'Gampaha', kiribathgoda: 'Gampaha',
  panadura: 'Kalutara', horana: 'Kalutara', beruwala: 'Kalutara', hikkaduwa: 'Galle', ambalangoda: 'Galle',
  weligama: 'Matara', tangalle: 'Hambantota', embilipitiya: 'Ratnapura', balangoda: 'Ratnapura', 'nuwara-eliya': 'Nuwara Eliya',
  hatton: 'Nuwara Eliya', bandarawela: 'Badulla', ella: 'Badulla', dambulla: 'Matale', sigiriya: 'Matale', kuliyapitiya: 'Kurunegala',
  chilaw: 'Puttalam', wennappuwa: 'Puttalam', kalmunai: 'Ampara', 'peradeniya': 'Kandy', gampola: 'Kandy',
};

// A valid district name, or '' (accepts any capitalisation).
function cleanDistrict(v) {
  const s = String(v || '').trim().toLowerCase();
  return DISTRICTS.find((d) => d.toLowerCase() === s) || '';
}
// Best guess from a town/city name: the district itself, or a known town in it.
function districtFromCity(city) {
  const s = String(city || '').trim().toLowerCase();
  return cleanDistrict(s) || TOWN_DISTRICT[s] || '';
}

module.exports = { DISTRICTS, cleanDistrict, districtFromCity };
