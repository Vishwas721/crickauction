// Batting slot and bowling type for modern-pool players, used by the squad
// balance penalties. Format 'BAT/BOWL':
//   BAT  – any of O (opener), M (middle order), F (finisher); '-' for none
//   BOWL – P (pace), S (spin) or '-' for a non-bowler
// Players not listed here fall back to their traits (see deriveSlots in
// src/lib/squadStructure.js); these entries fix where the traits are wrong
// or incomplete.
export const SLOT_OVERRIDES = {
  // Openers
  'Virat Kohli': 'O/-',
  'Rohit Sharma': 'O/-',
  'Shubman Gill': 'O/-',
  'Jos Buttler': 'OM/-',
  'KL Rahul': 'OM/-',
  'Sanju Samson': 'OM/-',
  'Ishan Kishan': 'OM/-',
  'Ruturaj Gaikwad': 'OM/-',
  'Devdutt Padikkal': 'OM/-',
  'Ayush Mhatre': 'O/-',
  'Shai Hope': 'OM/-',
  'Pathum Nissanka': 'O/-',
  'Sediqullah Atal': 'O/-',
  'Tom Banton': 'OM/-',
  'Sunil Narine': 'O/S',
  'Rachin Ravindra': 'O/S',
  'Will Jacks': 'OM/S',
  'Jacob Bethell': 'OM/S',

  // Middle order
  'Suryakumar Yadav': 'M/-',
  'Rishabh Pant': 'M/-',
  'Venkatesh Iyer': 'M/-',
  'Nitish Rana': 'M/-',
  'Rahul Tripathi': 'M/-',
  'Manish Pandey': 'M/-',
  'Daryl Mitchell': 'M/-',
  'Cameron Green': 'M/P',
  'Wiaan Mulder': 'M/P',
  'Axar Patel': 'M/S',
  'Washington Sundar': 'M/S',

  // Middle order + finishers
  'Heinrich Klaasen': 'MF/-',
  'Nicholas Pooran': 'MF/-',
  'Dhruv Jurel': 'MF/-',
  'Tristan Stubbs': 'MF/-',
  'Shivam Dube': 'MF/-',
  'Sherfane Rutherford': 'MF/-',
  'Marcus Stoinis': 'MF/P',
  'Sam Curran': 'MF/P',
  'Nitish Kumar Reddy': 'MF/P',
  'Ben Stokes': 'MF/P',
  'Naman Dhir': 'MF/S',
  'Mahipal Lomror': 'MF/S',

  // Finishers
  'Shimron Hetmyer': 'F/-',
  'Rovman Powell': 'F/-',
  'Abdul Samad': 'F/-',
  'Shashank Singh': 'F/-',
  'Ravindra Jadeja': 'F/S',
  'Michael Bracewell': 'F/S',
  'Jason Holder': 'F/P',
  'Azmatullah Omarzai': 'F/P',
  'Corbin Bosch': 'F/P',
  'Jamie Overton': 'F/P',

  // Bowling type fixes
  'Akeal Hosein': '-/S',
};
