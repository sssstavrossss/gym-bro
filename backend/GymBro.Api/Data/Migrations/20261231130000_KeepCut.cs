using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>A steep cut the person chose to keep, so it isn't said again for that cut at that rate or a slower one.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231130000_KeepCut")]
    public partial class KeepCut : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(
                name: "cut_kept_on",
                table: "profiles",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "cut_kept_rate_kg",
                table: "profiles",
                type: "numeric(3,2)",
                precision: 3,
                scale: 2,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "cut_kept_on", table: "profiles");
            migrationBuilder.DropColumn(name: "cut_kept_rate_kg", table: "profiles");
        }
    }
}
