export type TripEntry = {
  id:string; completedAt:string; method:string; gross:number; commission:number; earned:number;
};
export function summarizeTrips(rows:TripEntry[]) {
  let gross=0, cash=0, commission=0, earned=0, exceptions=0;
  for(const row of rows){
    const amounts=[row.gross,row.commission,row.earned];
    if(!amounts.every(n=>Number.isSafeInteger(n) && n>=0) || row.gross!==row.commission+row.earned) {
      exceptions++;
      continue;
    }
    gross+=row.gross;
    commission+=row.commission;
    earned+=row.earned;
    if(row.method==="cash") cash+=row.gross;
  }
  return {gross,cash,commission,earned,net:earned-cash,exceptions,trips:rows.length};
}

export function money(paise:number){
  return (paise/100).toLocaleString("en-IN",{style:"currency",currency:"INR"});
}
