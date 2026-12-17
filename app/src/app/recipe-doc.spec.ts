import { allLabels, infoLine, recipeDocHtml, safeFileName } from './recipe-doc';
import { emptyRecipe } from './recipe';

describe('recipe-doc', () => {
  it('builds the info line', () => {
    expect(infoLine(['Cakes'], ['Christmas'], "Mom's box")).toBe("Type: Cakes · Labels: Christmas · Source: Mom's box");
    expect(infoLine(['Cakes', 'Pastry'], [], '')).toBe('Type: Cakes, Pastry');
  });

  it('merges labels with the source name without duplicates', () => {
    expect(allLabels(['Christmas', ' grandma ', ''], 'Grandma')).toEqual(['Christmas', 'grandma']);
  });

  it('turns [Header] lines into sub-headings and escapes text', () => {
    const html = recipeDocHtml(
      { ...emptyRecipe(), title: 'Cake <best>', yield: '1 cake', ingredients: ['2 eggs', '[Glaze]', '1 cup sugar'], instructions: ['Mix', 'Bake'] },
      'Type: Cakes',
      ['data:image/jpeg;base64,AAAA'],
    );
    expect(html).toContain('<h1>Cake &lt;best&gt;</h1>');
    expect(html).toContain('<ul><li>2 eggs</li></ul><h3>Glaze</h3><ul><li>1 cup sugar</li></ul>');
    expect(html).toContain('<ol><li>Mix</li><li>Bake</li></ol>');
    expect(html).toContain('Yield: 1 cake');
    expect(html).toContain('<img src="data:image/jpeg;base64,AAAA"');
  });

  it('makes safe file names', () => {
    expect(safeFileName('Pie: Apple/Cherry?')).toBe('Pie Apple Cherry');
    expect(safeFileName('   ')).toBe('Untitled recipe');
  });
});
