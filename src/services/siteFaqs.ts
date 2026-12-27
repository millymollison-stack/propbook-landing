/**
 * Owner-approved questions and answers, keyed by property slug (25 Dec 2026).
 * Prices are filled in from the listing at publish time. Other answers do not
 * follow later edits to a listing, so update them here.
 * Never put phone numbers, gate or door codes in an answer: these are public.
 */
export type Faq = [question: string, answer: string];
/** null marks where the price answer goes. */
export const SITE_FAQS: Record<string, (Faq | null)[]> = {
  surfhousebaja: [
    ['Where is Surf House Baja?', "It is a beach house in rural Baja California, Mexico, about 4 hours' drive south of the US border, in front of the Shipwrecks surf break."],
    ['Is Surf House Baja safe?', "There is 24-hour security with 2 guards from the respected Eljedo, and the whole area is fenced."],
    ['How many people does it sleep?', 'Up to 8, with 4 bedrooms, 5 beds and 1 bathroom.'],
    ['What are the bedrooms like?', 'All have access to the oceanfront balcony. There are two doubles, a queen room with a writing desk and a single, plus a sofa bed in the upstairs hallway.'],
    null,
    ['Can I surf from the house?', 'Yes. The Shipwrecks right-hand point break is directly out front.'],
    ['When is Shipwrecks at its best?', 'On a big swell at high tide. On smaller days a rising tide helps. Mornings before 10am and evenings after 6pm usually avoid the wind.'],
    ['Are there surfboards at the house?', 'Yes, there are foam boards and used wetsuits.'],
    ['What amenities are there?', 'WiFi, smart TV, coffee maker, full kitchen, ping pong table, hammocks, swings, fire pit, yoga mats and 24-hour security.'],
    ['What is there to do nearby?', "Tide pools, fishing, stargazing, off-road racing routes, San Quintín's volcanoes and Oyster Bay, and a Friday market in Vicente Guerrero."],
    ['Can I go fishing?', 'Yes. Local fishermen sell their catch in front of the house most mornings, and trips to Isla San Martín leave from San Quintín.'],
    ['Where can I eat?', 'Try the tacos at Pericos, at the end of town. The local town has restaurants and supermarkets.'],
    ['When can I watch the Baja 500 and 1000?', 'The race routes run behind the property, so you can watch from the balcony during race season.'],
    ['How do I get there from the US?', 'Take the Highway 1D toll road to Ensenada, about 2 hours, then drive about 2 more hours south. The house is just off Highway 1.'],
  ],
  ravenswortha14: [
    ['Where is the house?', 'It is in Kensal Green, West London (NW10), about a 5-minute walk from Kensal Green station.'],
    ['How many people does it sleep?', 'Up to 6, in 3 bedrooms: two king beds and one queen, with 1 bathroom.'],
    null,
    ['What amenities are there?', 'WiFi, full kitchen, smart TV, coffee maker, heating, washer, workspace and linens.'],
    ['How do I get to central London?', 'Take the Bakerloo line from Kensal Green to Paddington, Baker Street, Oxford Circus, Piccadilly Circus or Waterloo.'],
    ['How do I get there from Heathrow?', 'Take the Elizabeth or Piccadilly line into central London, then the Bakerloo line. It takes around an hour.'],
    ['How do I get there from Gatwick?', 'Take a train to Victoria, then the Victoria and Bakerloo lines.'],
    ['Is there parking?', 'Parking outside is free at weekends and after 6pm on weekdays.'],
    ['Is it good for a work trip?', 'It has a workspace, WiFi and quick Tube links into central London.'],
    ['What is there to do nearby?', "Portobello Road Market, Notting Hill, Queen's Park, Grand Union Canal walks and Kensal Green Cemetery."],
    ['Where can I eat and drink?', 'Around Chamberlayne Road: Parlour, Sacro Cuore, Shishlique, The Chamberlayne, The Whippet Inn and Paradise by Way of Kensal Green.'],
  ],
};
