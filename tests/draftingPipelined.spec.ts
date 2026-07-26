import {expect} from 'chai';
import {cardsFromJSON} from '../src/server/createCard';
import {CardName} from '../src/common/cards/CardName';
import {Phase} from '../src/common/Phase';
import {Game} from '../src/server/Game';
import {IProjectCard} from '../src/server/cards/IProjectCard';
import {SelectCard} from '../src/server/inputs/SelectCard';
import {TestPlayer} from './TestPlayer';
import {testGame} from './TestGame';
import {finishGeneration} from './TestingUtils';
import {cast, toName} from '../src/common/utils/utils';
import {MarsMaths} from '../src/server/cards/pathfinders/MarsMaths';

// Tests for the pipelined draft variant: players draft independently instead of
// every round waiting for the slowest player to finish before anyone advances.
describe('pipelined drafting', () => {
  it('4 player - fast players advance rounds ahead of a player who has not picked at all', () => {
    const [game, blue, red, yellow, green] = testGame(4, {
      skipInitialShuffling: true,
      draftVariant: true,
      pipelinedDraft: true,
    });

    unshiftCards(game.projectDeck.drawPile, [
      // blue's round 1 hand
      CardName.ACQUIRED_COMPANY, CardName.ACQUIRED_SPACE_AGENCY, CardName.ADAPTATION_TECHNOLOGY, CardName.ADAPTED_LICHEN,
      // red's round 1 hand
      CardName.ADVANCED_ECOSYSTEMS, CardName.AEROBRAKED_AMMONIA_ASTEROID, CardName.ALGAE, CardName.ANTS,
      // yellow's round 1 hand
      CardName.AQUIFER_PUMPING, CardName.ARCHAEBACTERIA, CardName.ARCTIC_ALGAE, CardName.ARTIFICIAL_LAKE,
      // green's round 1 hand
      CardName.ARTIFICIAL_PHOTOSYNTHESIS, CardName.ASTEROID, CardName.ASTEROID_MINING, CardName.BEAM_FROM_A_THORIUM_ASTEROID,
    ]);

    game.generation = 1;
    finishGeneration(game); // generation becomes 2 (even) => passDirection 'after': blue->red->yellow->green->blue

    expect(draftSelection(blue)).deep.eq([CardName.ACQUIRED_COMPANY, CardName.ACQUIRED_SPACE_AGENCY, CardName.ADAPTATION_TECHNOLOGY, CardName.ADAPTED_LICHEN]);
    expect(draftSelection(green)).deep.eq([CardName.ARTIFICIAL_PHOTOSYNTHESIS, CardName.ASTEROID, CardName.ASTEROID_MINING, CardName.BEAM_FROM_A_THORIUM_ASTEROID]);

    // blue picks. Nobody is prompted to reselect -- pipelined draft has no repick.
    selectCard(blue, CardName.ACQUIRED_COMPANY);
    expect(blue.needsToDraft).eq(false);
    expect(blue.getWaitingFor()).eq(undefined);
    expect(red.draftQueue).has.length(1); // blue's leftover is waiting for red, who hasn't picked round 1 yet.

    // red picks their round 1 card and immediately advances to round 2, fed by blue --
    // without waiting for yellow or green to do anything.
    selectCard(red, CardName.ADVANCED_ECOSYSTEMS);
    expect(draftSelection(red)).deep.eq([CardName.ACQUIRED_SPACE_AGENCY, CardName.ADAPTATION_TECHNOLOGY, CardName.ADAPTED_LICHEN]);
    expect(red.draftRound).eq(2);

    // red races ahead a second time, fed again by blue's round-2 hand not existing yet --
    // this pick's leftover queues up behind yellow, who *still* hasn't picked round 1.
    selectCard(red, CardName.ACQUIRED_SPACE_AGENCY);
    expect(red.needsToDraft).eq(false);
    expect(yellow.draftQueue).has.length(2); // two hands are now waiting for yellow.

    // yellow finally picks round 1, and immediately drains one queued hand to reach round 2.
    selectCard(yellow, CardName.AQUIFER_PUMPING);
    expect(draftSelection(yellow)).deep.eq([CardName.AEROBRAKED_AMMONIA_ASTEROID, CardName.ALGAE, CardName.ANTS]);
    expect(yellow.draftRound).eq(2);
    expect(yellow.draftQueue).has.length(1); // red's round-3 leftover is already queued up.

    selectCard(yellow, CardName.AEROBRAKED_AMMONIA_ASTEROID);
    expect(draftSelection(yellow)).deep.eq([CardName.ADAPTATION_TECHNOLOGY, CardName.ADAPTED_LICHEN]);
    expect(yellow.draftRound).eq(3);

    selectCard(yellow, CardName.ADAPTATION_TECHNOLOGY);
    expect(yellow.needsToDraft).eq(false);

    // At this point yellow has drafted three rounds and red two, entirely without green
    // ever answering their very first prompt. Every one of those picks queued up behind
    // green in turn, so green now has a backlog of 3 hands waiting -- the deepest it can
    // get with 4 players, since blue (green's own downstream neighbor) only got to pick
    // once before running out of anyone else to feed it.
    expect(blue.draftRound).eq(1);
    expect(red.draftRound).eq(2);
    expect(yellow.draftRound).eq(3);
    expect(green.needsToDraft).eq(true);
    expect(green.draftQueue).has.length(3);

    // Draining the rest of the draft (whoever is currently prompted just picks their first
    // card) should still converge cleanly on the research phase for every player.
    let stillDrafting = true;
    while (stillDrafting) {
      stillDrafting = draftAnyWaitingPlayer([blue, red, yellow, green]);
    }

    expect(game.phase).eq(Phase.RESEARCH);
    for (const player of [blue, red, yellow, green]) {
      expect(player.needsToDraft).eq(undefined);
      expect(getWaitingFor(player).cards).has.length(4);
    }
  });

  it('2 player - pipelined draft reaches the same end state as an unblocked classic draft', () => {
    const [game, player, otherPlayer] = testGame(2, {
      skipInitialShuffling: true,
      draftVariant: true,
      pipelinedDraft: true,
    });

    unshiftCards(game.projectDeck.drawPile, [
      CardName.ACQUIRED_COMPANY, CardName.BIOFERTILIZER_FACILITY, CardName.CAPITAL, CardName.DECOMPOSERS,
      CardName.EARTH_OFFICE, CardName.FISH, CardName.GENE_REPAIR, CardName.HACKERS,
    ]);

    game.generation = 1;
    finishGeneration(game);

    selectCard(player, CardName.BIOFERTILIZER_FACILITY);
    // No repick prompt, unlike classic drafting.
    expect(player.getWaitingFor()).eq(undefined);
    selectCard(otherPlayer, CardName.GENE_REPAIR);

    expect(draftSelection(player)).deep.eq([CardName.EARTH_OFFICE, CardName.FISH, CardName.HACKERS]);
    expect(draftSelection(otherPlayer)).deep.eq([CardName.ACQUIRED_COMPANY, CardName.CAPITAL, CardName.DECOMPOSERS]);

    selectCard(player, CardName.FISH);
    selectCard(otherPlayer, CardName.ACQUIRED_COMPANY);

    expect(draftSelection(player)).deep.eq([CardName.CAPITAL, CardName.DECOMPOSERS]);
    expect(draftSelection(otherPlayer)).deep.eq([CardName.EARTH_OFFICE, CardName.HACKERS]);

    selectCard(player, CardName.DECOMPOSERS);
    selectCard(otherPlayer, CardName.EARTH_OFFICE);

    // The last card of each hand is kept automatically, no prompt needed.
    expect(player.needsToDraft).eq(undefined);
    expect(otherPlayer.needsToDraft).eq(undefined);
    expect(game.phase).eq(Phase.RESEARCH);

    expect(getWaitingFor(player).cards.map(toName)).to.have.members([
      CardName.BIOFERTILIZER_FACILITY, CardName.FISH, CardName.DECOMPOSERS, CardName.HACKERS,
    ]);
    expect(getWaitingFor(otherPlayer).cards.map(toName)).to.have.members([
      CardName.GENE_REPAIR, CardName.ACQUIRED_COMPANY, CardName.EARTH_OFFICE, CardName.CAPITAL,
    ]);
  });

  it('tracks the draft round per-player, not on the shared game counter', () => {
    const [game, mathsPlayer, other] = testGame(2, {
      skipInitialShuffling: true,
      draftVariant: true,
      pipelinedDraft: true,
    });
    mathsPlayer.playedCards.push(new MarsMaths());

    game.generation = 1;
    finishGeneration(game);

    // Round 1: Mars Maths draws 5 and keeps 2. The shared game.draftRound never
    // advances in pipelined mode -- only player.draftRound does.
    expect(mathsPlayer.draftRound).eq(1);
    expect(getWaitingFor(mathsPlayer).config.min).eq(2);
    expect(getWaitingFor(mathsPlayer).config.max).eq(2);

    const mathsHand = getWaitingFor(mathsPlayer).cards;
    cast(mathsPlayer.popWaitingFor(), SelectCard).process({
      type: 'card', cards: [mathsHand[0].name, mathsHand[1].name],
    });

    const otherHand = getWaitingFor(other).cards;
    cast(other.popWaitingFor(), SelectCard).process({type: 'card', cards: [otherHand[0].name]});

    // Round 2 for Mars Maths player: player.draftRound is now 2, so only 1 card is kept.
    // (Before tracking rounds per-player, this incorrectly stayed at "keep 2" forever,
    // because the shared game.draftRound is frozen at 1 throughout a pipelined iteration.)
    expect(mathsPlayer.draftRound).eq(2);
    expect(getWaitingFor(mathsPlayer).config.min).eq(1);
    expect(getWaitingFor(mathsPlayer).config.max).eq(1);
  });

  it('serializes and restores mid-draft with a queued-up backlog', () => {
    const [game, blue, red, yellow, green] = testGame(4, {
      skipInitialShuffling: true,
      draftVariant: true,
      pipelinedDraft: true,
    });

    unshiftCards(game.projectDeck.drawPile, [
      CardName.ACQUIRED_COMPANY, CardName.ACQUIRED_SPACE_AGENCY, CardName.ADAPTATION_TECHNOLOGY, CardName.ADAPTED_LICHEN,
      CardName.ADVANCED_ECOSYSTEMS, CardName.AEROBRAKED_AMMONIA_ASTEROID, CardName.ALGAE, CardName.ANTS,
      CardName.AQUIFER_PUMPING, CardName.ARCHAEBACTERIA, CardName.ARCTIC_ALGAE, CardName.ARTIFICIAL_LAKE,
      CardName.ARTIFICIAL_PHOTOSYNTHESIS, CardName.ASTEROID, CardName.ASTEROID_MINING, CardName.BEAM_FROM_A_THORIUM_ASTEROID,
    ]);

    game.generation = 1;
    finishGeneration(game);

    selectCard(blue, CardName.ACQUIRED_COMPANY);
    selectCard(red, CardName.ADVANCED_ECOSYSTEMS);
    selectCard(red, CardName.ACQUIRED_SPACE_AGENCY);
    // yellow and green never pick here, so green (fed by yellow, once yellow catches up)
    // hasn't been touched at all, and yellow's queue (fed by red) has backed up to depth 2.
    expect(yellow.draftQueue).has.length(2);
    expect(green.needsToDraft).eq(true);

    const restored = Game.deserialize(game.serialize());
    const [rBlue, rRed, rYellow, rGreen] = restored.players;

    expect(rBlue.needsToDraft).eq(false);
    expect(rBlue.draftQueue).has.length(0);
    expect(rRed.needsToDraft).eq(false);
    expect(rRed.draftQueue).has.length(0);
    expect(rYellow.needsToDraft).eq(true);
    expect(rYellow.draftQueue.map((hand) => hand.map(toName))).deep.eq([
      [CardName.AEROBRAKED_AMMONIA_ASTEROID, CardName.ALGAE, CardName.ANTS],
      [CardName.ADAPTATION_TECHNOLOGY, CardName.ADAPTED_LICHEN],
    ]);
    expect(cast(rYellow.getWaitingFor(), SelectCard).cards.map(toName)).deep.eq([
      CardName.AQUIFER_PUMPING, CardName.ARCHAEBACTERIA, CardName.ARCTIC_ALGAE, CardName.ARTIFICIAL_LAKE,
    ]);
    expect(rGreen.needsToDraft).eq(true);

    // The restored game should be able to resume the draft normally.
    const rYellowInput = cast(rYellow.getWaitingFor(), SelectCard);
    rYellow.clearWaitingFor();
    rYellowInput.process({type: 'card', cards: [CardName.AQUIFER_PUMPING]});
    expect(rYellow.draftRound).eq(2);
  });
});

function unshiftCards(deck: Array<IProjectCard>, cards: Array<CardName>) {
  deck.unshift(...cardsFromJSON(cards));
}

function getWaitingFor(player: TestPlayer): SelectCard<IProjectCard> {
  return cast(player.getWaitingFor(), SelectCard<IProjectCard>);
}

function draftSelection(player: TestPlayer) {
  return getWaitingFor(player).cards.map(toName);
}

function selectCard(player: TestPlayer, cardName: CardName) {
  const selectCard = cast(player.popWaitingFor(), SelectCard);
  const card = selectCard.cards.find((c) => c.name === cardName);
  if (card === undefined) {
    throw new Error(`${cardName} isn't in list`);
  }
  selectCard.process({type: 'card', cards: [card.name]});
}

function draftAnyWaitingPlayer(players: ReadonlyArray<TestPlayer>): boolean {
  for (const player of players) {
    if (player.needsToDraft === true) {
      const selectCard = cast(player.popWaitingFor(), SelectCard);
      selectCard.process({type: 'card', cards: [selectCard.cards[0].name]});
      return true;
    }
  }
  return false;
}
