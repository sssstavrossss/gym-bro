using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>Additive. How a food's amount is picked on a touch screen: keypad or tape, null (the keypad) until switched.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261215090000_AddFoodPicker")]
    public partial class AddFoodPicker : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(name: "food_picker", table: "profiles", type: "character varying(8)", maxLength: 8, nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "food_picker", table: "profiles");
        }
    }
}
