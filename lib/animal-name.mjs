// 작업 브랜치 이름: 색이나 느낌 + 동물, 두 단어를 뽑는다 (amber-otter). 목록에서 잘리지 않게 짧은 말만 둔다
const FIRST = 'amber azure brave brisk calm clever cocoa copper coral cosmic cozy crimson dapper eager fuzzy gentle golden happy hazel indigo ivory jade jolly lemon lilac lucky lunar maple mellow merry minty misty mossy nimble olive peachy plucky polar quiet rosy ruby rustic sandy silver snowy solar sunny swift tidy velvet violet witty'.split(' ');
const ANIMAL = 'alpaca badger beaver bison bunny camel cheetah cobra corgi crane deer dingo dolphin eagle falcon ferret finch fox gecko gibbon goose heron hippo husky ibis iguana jackal jaguar kitten koala lemur leopard llama lynx magpie marten meerkat mole moose newt ocelot orca otter owl panda panther parrot pelican penguin pony puffin quokka rabbit raccoon raven robin salmon seal sloth sparrow squid stork swan tiger toucan turtle walrus weasel whale wolf wombat yak zebra'.split(' ');
export const FIRSTS = FIRST, ANIMALS = ANIMAL;
const pick = (list, rand) => list[Math.floor(rand() * list.length)];
// taken = 이미 있는 브랜치 이름들. 겹치면 다시 뽑고, 계속 겹치면 뒤에 숫자를 붙인다
export function animalName(taken = [], rand = Math.random) {
  const used = new Set(taken);
  let name;
  for (let i = 0; i < 50; i++) { name = `${pick(FIRST, rand)}-${pick(ANIMAL, rand)}`; if (!used.has(name)) return name; }
  for (let i = 2; ; i++) if (!used.has(`${name}-${i}`)) return `${name}-${i}`;
}
