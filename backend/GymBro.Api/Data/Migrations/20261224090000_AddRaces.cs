using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Race day (docs/training.md, Plans side by side, Race day): a race is a life event of kind "race", with an
    /// optional name and, once raced, the time it took.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261224090000_AddRaces")]
    public partial class AddRaces : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "name",
                table: "life_events",
                type: "character varying(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "seconds",
                table: "life_events",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "seconds",
                table: "life_events");

            migrationBuilder.DropColumn(
                name: "name",
                table: "life_events");
        }
    }
}
