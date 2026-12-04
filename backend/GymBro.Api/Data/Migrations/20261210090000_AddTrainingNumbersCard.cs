using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Additive. Home's Training numbers card: its hidden pages and page order (null until first saved, as the other
    /// cards'), and the Big three and Your lifts picks (null is the defaults).
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261210090000_AddTrainingNumbersCard")]
    public partial class AddTrainingNumbersCard : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            foreach (var column in new[] { "training_numbers_hidden", "training_numbers_order", "big_three", "card_lifts" })
            {
                migrationBuilder.AddColumn<string[]>(name: column, table: "profiles", type: "text[]", nullable: true);
            }
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            foreach (var column in new[] { "training_numbers_hidden", "training_numbers_order", "big_three", "card_lifts" })
            {
                migrationBuilder.DropColumn(name: column, table: "profiles");
            }
        }
    }
}
