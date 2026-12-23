using GymBro.Api.Foods;

namespace GymBro.Api.Tests;

public sealed class FoodIconWordTests
{
    public static TheoryData<string, string, string> Labelled()
    {
        var data = new TheoryData<string, string, string>();
        foreach (var line in File.ReadLines(Path.Combine(AppContext.BaseDirectory, "Fixtures", "food-icons.tsv")).Skip(1))
        {
            var cells = line.Split('\t');
            data.Add(cells[0], cells[1], cells[2]);
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(Labelled))]
    public void A_labelled_food_gets_its_icon(string icon, string nameEn, string name) =>
        Assert.Equal(icon, FoodIcons.ForFood(null, nameEn, name));

    [Fact]
    public void A_name_no_word_fits_is_a_dish_as_a_recipe_and_other_as_a_food()
    {
        Assert.Equal("other", FoodIcons.ForFood(null, null, "Zzqx"));
        Assert.Equal("dish", FoodIcons.ForRecipe(null, "Zzqx"));
    }

    [Fact]
    public void A_name_typed_with_combining_marks_reads_as_the_composed_one() =>
        Assert.Equal(FoodIcons.ForName("blåbær"), FoodIcons.ForName("Bla\u030Abær"));
}
